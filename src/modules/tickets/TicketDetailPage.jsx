import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import * as ticketService from './services/ticketService';
import { notify } from '../../services/notifications/notificationService';
import { logAudit } from '../../services/audit/auditService';
import { getSignedFileUrls } from '../../services/supabase/secureStorage';
import { filterValidFiles } from '../../utils/validators';
import { useToast } from '../../components/common/Toast';
import { useEmployees } from '../../hooks/useEmployees';
import { TICKET_STATUSES, TICKET_STATUS_COLORS } from './constants';
import StatusBadge from '../../components/common/StatusBadge';
import { STATUS_EMOJI } from '../../utils/employeeStatus';
import Modal from '../../components/common/Modal';
import AttachmentPreview from './components/AttachmentPreview';

const fmtTimestamp = (iso) => {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString([], { day: '2-digit', month: 'short' })}, ${time}`;
};

export default function TicketDetailPage() {
  const { id } = useParams();
  const { user, profile, isAdmin } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const employees = useEmployees();
  const [ticket, setTicket] = useState(null);
  const [comments, setComments] = useState([]);
  const [fileUrls, setFileUrls] = useState(new Map());
  const [participants, setParticipants] = useState([]);
  const [body, setBody] = useState('');
  const [addingParticipant, setAddingParticipant] = useState('');
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const bottomRef = useRef(null);
  const fileRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);

  const load = async () => {
    setTicket(await ticketService.getTicket(id));
    const commentRows = await ticketService.listComments(id);
    setComments(commentRows);
    setParticipants(await ticketService.listTicketParticipants(id));
    // ticket-attachments is a private bucket — mint short-lived signed URLs for
    // every file/voice comment on load, rather than storing/reusing a
    // permanent link. 1hr expiry covers a normal viewing session.
    const filePaths = commentRows.filter((c) => c.is_file && c.file_path).map((c) => c.file_path);
    setFileUrls(await getSignedFileUrls('ticket-attachments', filePaths, 3600));
  };

  useEffect(() => { load(); }, [id]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [comments]);

  const notifyTicketMembers = async (title, snippet) => {
    const participantIds = participants.map((p) => p.user_id);
    const targets = [ticket.raised_by, ticket.assigned_to, ...participantIds].filter((tid) => tid && tid !== user.id);
    for (const targetId of [...new Set(targets)]) {
      await notify({ userId: targetId, title, body: `${profile.full_name}: ${snippet}`, type: 'info', linkType: 'ticket', linkId: id });
    }
  };

  const send = async () => {
    if (!body.trim()) return;
    const sentBody = body;
    await ticketService.sendComment({ ticketId: id, authorId: user.id, authorName: profile.full_name, body: sentBody });
    setBody('');
    await notifyTicketMembers(`New reply on ${ticket.ticket_ref}`, sentBody.slice(0, 80));
    load();
  };

  // Upload any number of files in one go; each becomes its own message, one notification at the end.
  const sendFiles = async (files) => {
    const { valid, errors } = filterValidFiles(files);
    errors.forEach((m) => showToast(m, 'error'));
    if (!valid.length) return;
    setUploading(true);
    let done = 0;
    try {
      for (const file of valid) {
        try {
          const path = await ticketService.uploadTicketAttachment(id, file);
          await ticketService.sendComment({ ticketId: id, authorId: user.id, authorName: profile.full_name, body: file.name, isFile: true, filePath: path });
          done++;
        } catch (e) {
          showToast(`${file.name}: upload failed — ${e.message}`, 'error');
        }
      }
      if (done) await notifyTicketMembers(`New attachment${done > 1 ? 's' : ''} on ${ticket.ticket_ref}`, done > 1 ? `${done} files` : valid[0].name);
      load();
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const toggleVoiceReply = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const file = new File([blob], `voice-reply-${Date.now()}.webm`, { type: blob.type });
        setUploading(true);
        try {
          const path = await ticketService.uploadTicketAttachment(id, file);
          await ticketService.sendComment({ ticketId: id, authorId: user.id, authorName: profile.full_name, body: 'Voice reply', isFile: true, filePath: path, isVoiceNote: true });
          await notifyTicketMembers(`New voice reply on ${ticket.ticket_ref}`, 'Voice note');
          load();
        } catch (e) {
          showToast('Upload failed: ' + e.message, 'error');
        } finally {
          setUploading(false);
        }
      };
      recorder.start();
      setRecording(true);
    } catch {
      showToast("Couldn't access the microphone", 'error');
    }
  };

  const logFollowUp = async () => {
    const count = await ticketService.logNewQuery({ ticketId: id, authorId: user.id, authorName: profile.full_name });
    await logAudit({ userId: user.id, userName: profile.full_name, action: 'UPDATE', module: 'Tickets', recordId: id, details: `Logged follow-up query #${count}` });
    await notifyTicketMembers(`New query on ${ticket.ticket_ref}`, `Follow-up #${count} received — clock reset`);
    showToast(`Logged as query #${count} — "open for" clock reset`, 'success');
    load();
  };

  const changeStatus = async (status) => {
    await ticketService.updateTicketStatus(id, status, profile.full_name);
    await logAudit({ userId: user.id, userName: profile.full_name, action: 'UPDATE', module: 'Tickets', recordId: id, details: `Status → ${status}` });
    // Notify the other party — whoever didn't make this change.
    const notifyTargets = [ticket.raised_by, ticket.assigned_to].filter((id) => id && id !== user.id);
    for (const targetId of [...new Set(notifyTargets)]) {
      await notify({ userId: targetId, title: `Ticket ${status.toLowerCase()}`, body: ticket.subject, type: 'info', linkType: 'ticket', linkId: id });
    }
    showToast(`Ticket marked ${status}`, 'success');
    load();
  };

  const addParticipant = async () => {
    if (!addingParticipant) return;
    await ticketService.addTicketParticipant(id, addingParticipant);
    await notify({ userId: addingParticipant, title: 'You were tagged on a ticket', body: ticket.subject, type: 'info', linkType: 'ticket', linkId: id });
    setAddingParticipant('');
    showToast('Team member tagged', 'success');
    load();
  };

  const doDelete = async () => {
    setDeleting(true);
    try {
      await ticketService.deleteTicket(id);
      await logAudit({ userId: user.id, userName: profile.full_name, action: 'DELETE', module: 'Tickets', recordId: id, details: `Ticket deleted: ${ticket.subject}` });
      showToast('Ticket deleted', 'success');
      navigate('/tickets');
    } catch (e) {
      showToast('Delete failed: ' + e.message, 'error');
      setDeleting(false);
    }
  };

  if (!ticket) return <div className="full-loader"><i className="spin ti ti-loader" /></div>;

  const taggableEmployees = employees.filter((e) => e.id !== ticket.assigned_to && !participants.some((p) => p.user_id === e.id));

  return (
    <div className="ticket-detail">
      <div className="ticket-main card">
        <div className="page-hdr">
          <div>
            <span className="ticket-ref">{ticket.ticket_ref}</span>
            {ticketService.hasFollowUps(ticket) && (
              <span title={`${ticket.query_count} queries logged on this ticket`} style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, color: 'var(--gold)', border: '1px solid var(--gold)', borderRadius: 20, padding: '1px 8px' }}>
                Follow-up ×{ticket.query_count}
              </span>
            )}
            <h2>{ticket.subject}</h2>
            {ticket.client_name && <div style={{ fontSize: 12.5, color: 'var(--text3)' }}>Client: <b>{ticket.client_name}</b></div>}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={logFollowUp} title="Client raised a new question on this open ticket">
              <i className="ti ti-message-circle-plus" /> New Query
            </button>
            <select value={ticket.status} onChange={(e) => changeStatus(e.target.value)}>
              {TICKET_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            {isAdmin && (
              <button className="btn" onClick={() => setConfirmDelete(true)} title="Delete ticket" style={{ color: 'var(--red)' }}>
                <i className="ti ti-trash" />
              </button>
            )}
          </div>
        </div>
        {ticket.description && (
          <div style={{
            fontSize: 13.5, color: 'var(--text2)', background: 'var(--ivory3)',
            border: '1px solid var(--border2)', borderRadius: 8, padding: '10px 12px',
            marginBottom: 10, lineHeight: 1.5, whiteSpace: 'pre-wrap',
          }}>
            {ticket.description}
          </div>
        )}
        {ticket.ticket_type && (
          <p style={{ fontSize: 11.5, color: 'var(--text4)', marginBottom: 10 }}>
            {ticket.ticket_type}{ticket.ticket_subtype ? ` · ${ticket.ticket_subtype}` : ''}
          </p>
        )}
        {ticket.status === 'Closed' && ticket.closed_by && (
          <div style={{ fontSize: 11.5, color: 'var(--green)', marginBottom: 10 }}>
            <i className="ti ti-check" /> Closed by {ticket.closed_by} on {new Date(ticket.closed_at).toLocaleString()}
          </div>
        )}
        <div className="chat-messages"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); sendFiles(Array.from(e.dataTransfer.files)); } }}>
          {comments.length === 0 && <div className="table-empty">No messages yet — say hello to get started</div>}
          {comments.map((c) => (
            <div key={c.id} className={`chat-bubble ${c.author_name === profile.full_name ? 'mine' : ''}`}>
              <div className="chat-author">{c.author_name} <span style={{ color: 'var(--text4)', fontWeight: 400 }}>· {fmtTimestamp(c.created_at)}</span></div>
              {c.is_voice_note ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <i className="ti ti-microphone" style={{ color: 'var(--gold)' }} />
                  <audio controls src={fileUrls.get(c.file_path)} style={{ height: 32, maxWidth: 220 }} />
                </div>
              ) : c.is_file ? (
                <AttachmentPreview name={c.body} url={fileUrls.get(c.file_path)} />
              ) : <div>{c.body}</div>}
            </div>
          ))}
          <div ref={bottomRef} />
        </div>
        <div className="chat-input-row">
          <input ref={fileRef} type="file" multiple style={{ display: 'none' }} onChange={(e) => e.target.files.length && sendFiles(Array.from(e.target.files))} />
          <button className="btn" onClick={() => fileRef.current.click()} disabled={uploading} title="Attach file">
            <i className={uploading ? 'ti ti-loader spin' : 'ti ti-paperclip'} />
          </button>
          <button
            className="btn"
            onClick={toggleVoiceReply}
            disabled={uploading}
            title={recording ? 'Stop recording' : 'Record voice reply'}
            style={recording ? { background: '#C0392B12', borderColor: 'var(--red)', color: 'var(--red)' } : undefined}
          >
            <i className={recording ? 'ti ti-player-stop' : 'ti ti-microphone'} />
          </button>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Type message... (Enter to send, Shift+Enter for new line, paste or drop files)"
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter inserts a newline; ignore Enter while an IME is composing.
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.items)
                .filter((item) => item.kind === 'file')
                .map((item) => item.getAsFile()).filter(Boolean)
                .map((blob, i) => (blob.name && blob.name !== 'image.png' ? blob
                  : new File([blob], `pasted-${Date.now()}-${i}.${blob.type.split('/')[1] || 'png'}`, { type: blob.type })));
              if (!files.length) return; // plain text paste goes through untouched
              e.preventDefault();
              sendFiles(files);
            }} />
          <button className="btn btn-gold" onClick={send} aria-label="Send message"><i className="ti ti-send" /></button>
        </div>
      </div>
      <div className="ticket-side">
        <div className="card">
          <div className="card-title">Ticket Info</div>
          <div className="dup-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span>Status</span>
            <StatusBadge status={ticket.status} colors={TICKET_STATUS_COLORS} />
          </div>
          <div className="dup-row">{ticketService.daysOpenLabel(ticket)}</div>
          {ticketService.hasFollowUps(ticket) && (
            <div className="dup-row" style={{ fontSize: 11, color: 'var(--text4)' }}>
              Originally raised {ticketService.totalAgeLabel(ticket)} · {ticket.query_count} queries logged
            </div>
          )}
          <div className="dup-row">Priority: {ticket.priority}</div>
          <div className="dup-row">Client: {ticket.client_name || '—'}</div>
          <div className="dup-row">Raised by: {ticket.raised_name}{ticket.raised_via_voice ? ' 🎤' : ''}</div>
          <div className="dup-row">Raised on: {ticketService.fmtShortDate(ticket.created_at)}</div>
          <div className="dup-row">Assigned to: {ticket.assigned_name || '—'}</div>
        </div>

        <div className="card" style={{ marginTop: 12 }}>
          <div className="card-title">Tagged Team Members</div>
          {participants.length === 0 && <div style={{ fontSize: 12, color: 'var(--text4)' }}>No one else tagged yet</div>}
          {participants.map((p) => (
            <div key={p.user_id} className="dup-row">
              <i className="ti ti-user" /> {p.profiles?.full_name || p.user_id}
            </div>
          ))}
          {taggableEmployees.length > 0 && (
            <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
              <select value={addingParticipant} onChange={(e) => setAddingParticipant(e.target.value)} style={{ flex: 1 }}>
                <option value="">Tag someone...</option>
                {taggableEmployees.map((e) => <option key={e.id} value={e.id}>{STATUS_EMOJI[e.effective_status] || '🟢'} {e.full_name}{e.effective_status === 'On Leave' ? ' — On Leave' : ''}</option>)}
              </select>
              <button className="btn" onClick={addParticipant} aria-label="Add tagged team member"><i className="ti ti-plus" /></button>
            </div>
          )}
          <p style={{ fontSize: 11, color: 'var(--text4)', marginTop: 10 }}>
            Only people on this list (plus admins) can see this ticket and close it.
          </p>
        </div>
      </div>

      <Modal
        open={confirmDelete}
        title="Delete this ticket?"
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <button className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
            <button className="btn" style={{ background: 'var(--red)', color: '#fff' }} onClick={doDelete} disabled={deleting}>
              {deleting ? 'Deleting...' : 'Delete Permanently'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: 'var(--text3)' }}>
          This permanently deletes <b>{ticket.ticket_ref}</b> — {ticket.subject} — along with every reply,
          voice note, and attachment in it. This can't be undone.
        </p>
      </Modal>
    </div>
  );
}
