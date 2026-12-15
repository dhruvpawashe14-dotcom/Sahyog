# Sahyog audit — findings & fixes

| # | Sev | Issue | Fix |
|---|-----|-------|-----|
| 1 | Critical | `profiles_update` let any user set own `role='admin'` | trigger `guard_profile_update` (019) |
| 2 | Critical | `handle_new_user` trusted `raw_user_meta_data.role` | always `employee` (019) |
| 3 | High | Anyone could insert themselves into `ticket_participants` of any ticket → read ticket + comments | insert only by ticket members (019) |
| 4 | High | `ticket-attachments` bucket readable by all logged-in users | members/admin only (019) |
| 5 | Med | Anyone could comment on any ticket | members only (019) |
| 6 | Bug | No DELETE policies → delete ticket/claim silently did nothing | admin delete policies (019) |
| 7 | Bug | No INSERT policy on `notifications` → `notify()` always failed | added (019) |
| 8 | Bug | Columns `is_voice_note`, `last_reminded_at` never migrated → comment inserts fail on clean DB | added (019) |
| 9 | Bug | `app_settings` upsert / document status update lacked policies | added (019) |
| 10 | Low | `audit_logs` forgeable under another user id | `user_id = auth.uid()` (019) |
| 11 | Low | SECURITY DEFINER fns without `search_path` | pinned (019) |
| 12 | Bug | `sendComment` reset every ticket to "In Progress" (even Closed / Quote Sent) | only `Open`→`In Progress`; follow-up logging still reopens |
| 13 | Bug | Search `.or()` built from raw input (filter injection, breaks on commas) | sanitised |
| 14 | Bug | Raw `file.name` in storage path → uploads fail on `[ ] # é` | `safeFileName()` |
| 15 | Bug | `send-notification-email/index.ts` was actually the reminders job (ran a full sweep on every notify, no email sent) | split into `ticket-reminders` + real Resend function |

Not changed (design decisions / for you to confirm):
- Clients, leads, KYC docs, claims, tasks readable by every logged-in employee (by request in 010/011). PAN/Aadhaar stored plaintext.
- `kyc-documents` and `claim-documents` buckets still readable by any logged-in user.
- `admin-create-user` edge function referenced by `authService.inviteTeamMember` doesn't exist (unused in UI).
- Migration `016` missing (numbering gap), `007b` duplicates the 007 profile fix.
- `xlsx@0.18.5` has known advisories (prototype pollution/ReDoS) — only matters for untrusted uploads.

## Round 2 — team requests
- Ticket order: sorted by latest activity (`last_activity_at`, migration 020) — reopened/replied/closed tickets move to top. Reopening clears old close stamp.
- Multi-file upload in ticket chat (picker, paste, drag-and-drop), one notification per batch.
- Enter sends, Shift+Enter = new line.
- Inline previews: image thumbnails + lightbox, video player, PDF frame.
