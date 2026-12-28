// The confirmation, once a session, that the user may save what they download.

import { $ } from "./dom.js";
import { state } from "./state.js";

const rightsDialog = $("#rightsDialog");
const cancelButton = $("#cancelRightsButton");
const confirmButton = $("#confirmRightsButton");
let pending = null;

// Runs an action that needs the confirmation, asking for it first if needed.
export async function withRights(action, onDeclined = () => {}) {
  const result = await action();
  if (!result.needsPermission) return result;
  return new Promise((resolve) => {
    pending = {
      confirm: () => resolve(action()),
      decline: () => {
        onDeclined();
        resolve(null);
      },
    };
    rightsDialog.showModal();
  });
}

cancelButton.addEventListener("click", () => {
  rightsDialog.close();
  pending?.decline();
  pending = null;
});

rightsDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  cancelButton.click();
});

confirmButton.addEventListener("click", async () => {
  if (!pending) return;
  confirmButton.disabled = true;
  await window.mediaScout.confirmDownloadRights();
  state.rightsConfirmed = true;
  rightsDialog.close();
  confirmButton.disabled = false;
  const { confirm } = pending;
  pending = null;
  confirm();
});
