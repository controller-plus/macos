// Destructive edits stay inside the app, with Cancel focused first.
export function confirmDelete(message) {
  const dialog = document.getElementById('confirm-dialog');
  document.getElementById('confirm-message').textContent = message;
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), { once: true });
    document.getElementById('confirm-cancel').onclick = () => dialog.close('cancel');
    document.getElementById('confirm-delete').onclick = () => dialog.close('delete');
    dialog.showModal();
    document.getElementById('confirm-cancel').focus();
  });
}
