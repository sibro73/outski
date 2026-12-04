// ---------- legal links: imprint, privacy policy, privacy settings ----------
// The links live in template.html (class "legal": start screen, settings, shop). Hidden in the replay/render view for
// the videos (?replay=… or ?render=…), so they never show up in a recording.
import { $, LS } from './util.js';

if (/[?&](replay|render)=/.test(location.search)) document.body.classList.add('nolegal');

// "Privacy settings": opens Google's consent message once the Google CMP (AdSense, Privacy & messaging) runs on the
// page. Until then there are no ad or tracking cookies to withdraw, and the button says so.
function openPrivacySettings(btn) {
  const fc = window.googlefc;
  if (fc && typeof fc.showRevocationMessage === 'function') { fc.showRevocationMessage(); return; }
  if (fc && Array.isArray(fc.callbackQueue)) { fc.callbackQueue.push({ CONSENT_API_READY: () => fc.showRevocationMessage() }); return; }
  const note = btn.parentElement.querySelector('.consentNote');
  if (note) note.hidden = false;
}
document.querySelectorAll('.privacySettings').forEach(b => { b.onclick = () => openPrivacySettings(b); });

// player ID in the settings, so a player can name it in a request to see or delete their data
function showPlayerId() {
  const el = $('playerId'), pid = LS.get('dd2:pid');
  if (!el) return;
  el.hidden = !pid;
  el.textContent = pid ? `Player ID: ${pid}` : '';
}
showPlayerId();
const gear = $('gear');
if (gear) gear.addEventListener('click', showPlayerId);
