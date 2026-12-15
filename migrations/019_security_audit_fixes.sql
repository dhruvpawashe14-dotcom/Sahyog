-- ═══════════════════════════════════════════════════════════
-- MIGRATION 019 — Security & correctness audit fixes
-- Safe to re-run. Run in Supabase SQL Editor after 018.
--
-- 1. CRITICAL: any user could UPDATE their own profile row and set role='admin'.
-- 2. CRITICAL: handle_new_user() trusted raw_user_meta_data->>'role' (signup => admin).
-- 3. HIGH: any user could add themselves to ticket_participants of ANY ticket,
--    which unlocks that ticket + all its comments (bypasses ticket privacy).
-- 4. HIGH: ticket-attachments storage readable by every logged-in user
--    (bypasses ticket privacy). Now ticket members + admins only.
-- 5. MED: any user could comment on any ticket.
-- 6. BUG: no DELETE policies -> deleteTicket / deleteClaim silently deleted nothing.
-- 7. BUG: no INSERT policy on notifications -> notify() always failed.
-- 8. BUG: columns used by the app but never migrated (is_voice_note, last_reminded_at).
-- 9. BUG: app_settings upsert needs INSERT; documents status update needs UPDATE.
-- 10. audit_logs rows could be forged under another user's id.
-- 11. SECURITY DEFINER functions now pin search_path.
-- ═══════════════════════════════════════════════════════════

-- ── 11 + 2. Hardened helper + signup trigger ─────────────────
CREATE OR REPLACE FUNCTION is_admin()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin');
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  -- Role is NEVER taken from user-supplied metadata. Promote admins via SQL / admin screen.
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email,'@',1)),
    'employee'
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ── 1. Block self-promotion ──────────────────────────────────
-- Trigger (not just policy) so column-level changes are enforced.
-- auth.uid() IS NULL = SQL editor / service role, which is allowed.
CREATE OR REPLACE FUNCTION guard_profile_update()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.role  IS DISTINCT FROM OLD.role  THEN RAISE EXCEPTION 'Only an admin can change roles'; END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN RAISE EXCEPTION 'Only an admin can change email'; END IF;
    IF NEW.id    IS DISTINCT FROM OLD.id    THEN RAISE EXCEPTION 'Cannot change id'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_guard_profile_update ON profiles;
CREATE TRIGGER trg_guard_profile_update BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION guard_profile_update();

-- ── Ticket membership helper (bypasses RLS; used only in NEW policies) ──
CREATE OR REPLACE FUNCTION can_access_ticket(ticket_id_param BIGINT)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN public.is_admin()
    OR EXISTS (SELECT 1 FROM public.tickets t
               WHERE t.id = ticket_id_param AND (t.raised_by = auth.uid() OR t.assigned_to = auth.uid()))
    OR EXISTS (SELECT 1 FROM public.ticket_participants p
               WHERE p.ticket_id = ticket_id_param AND p.user_id = auth.uid());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- ── 3. Only ticket members can tag others ────────────────────
DROP POLICY IF EXISTS "ticket_participants_insert" ON ticket_participants;
DROP POLICY IF EXISTS "ticket_participants_insert_members" ON ticket_participants;
CREATE POLICY "ticket_participants_insert_members" ON ticket_participants FOR INSERT
  WITH CHECK (can_access_ticket(ticket_id));

-- ── 5. Only ticket members can comment ───────────────────────
DROP POLICY IF EXISTS "comments_insert" ON ticket_comments;
DROP POLICY IF EXISTS "comments_insert_members" ON ticket_comments;
CREATE POLICY "comments_insert_members" ON ticket_comments FOR INSERT
  WITH CHECK (author_id = auth.uid() AND can_access_ticket(ticket_id));

-- ── 4. Ticket attachments: members only (path = tickets/<ticket_id>/<file>) ──
DROP POLICY IF EXISTS "ticket_attach_read" ON storage.objects;
DROP POLICY IF EXISTS "ticket_attach_upload" ON storage.objects;
DROP POLICY IF EXISTS "ticket_attach_read_members" ON storage.objects;
DROP POLICY IF EXISTS "ticket_attach_upload_members" ON storage.objects;
CREATE POLICY "ticket_attach_read_members" ON storage.objects FOR SELECT
  USING (bucket_id = 'ticket-attachments'
         AND (storage.foldername(name))[1] = 'tickets'
         AND public.can_access_ticket(NULLIF((storage.foldername(name))[2], '')::BIGINT));
CREATE POLICY "ticket_attach_upload_members" ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'ticket-attachments'
         AND (storage.foldername(name))[1] = 'tickets'
         AND public.can_access_ticket(NULLIF((storage.foldername(name))[2], '')::BIGINT));

-- ── 6. Admin-only deletes (UI already restricts to admin) ────
DROP POLICY IF EXISTS "tickets_delete_admin" ON tickets;
CREATE POLICY "tickets_delete_admin" ON tickets FOR DELETE USING (is_admin());
DROP POLICY IF EXISTS "claims_delete_admin" ON claims;
CREATE POLICY "claims_delete_admin" ON claims FOR DELETE USING (is_admin());

-- ── 7. Notifications: any logged-in user may notify a colleague ──
DROP POLICY IF EXISTS "notif_insert" ON notifications;
CREATE POLICY "notif_insert" ON notifications FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

-- ── 8. Missing columns ───────────────────────────────────────
ALTER TABLE ticket_comments ADD COLUMN IF NOT EXISTS is_voice_note BOOLEAN DEFAULT FALSE;
ALTER TABLE tickets         ADD COLUMN IF NOT EXISTS last_reminded_at TIMESTAMPTZ;

-- ── 9. Settings insert (upsert of new keys) + document status update ──
DROP POLICY IF EXISTS "settings_insert_admin" ON app_settings;
CREATE POLICY "settings_insert_admin" ON app_settings FOR INSERT WITH CHECK (is_admin());
DROP POLICY IF EXISTS "docs_update_admin" ON documents;
CREATE POLICY "docs_update_admin" ON documents FOR UPDATE USING (is_admin());

-- ── 10. Audit log: cannot be written as someone else ─────────
DROP POLICY IF EXISTS "audit_insert" ON audit_logs;
CREATE POLICY "audit_insert" ON audit_logs FOR INSERT WITH CHECK (user_id = auth.uid());
