import { handleFormError, openModal, toast, withBusy } from "./ui.js";

/**
 * Open a modal with a form and one consistent submit lifecycle.
 *
 * The caller keeps ownership of the fields and payload. This helper only
 * handles validation, busy state, errors, closing and an optional refresh.
 */
export function openFormModal({
  title,
  size = "",
  body = "",
  footer = "",
  submitId = "form-save",
  dismissable = true,
  errorBox,
  validate,
  onSubmit,
  onSuccess,
  refresh,
  onMount,
  onClose,
}) {
  const selector = errorBox === false ? null : errorBox || "[data-form-error]";
  const errorHtml = errorBox === false || errorBox ? "" : `<div class="auth-error hidden" data-form-error></div>`;

  const { modal, close } = openModal({
    title,
    size,
    dismissable,
    body: `${body}${errorHtml}`,
    footer,
    onClose,
    onMount: (root, closeFn) => {
      let submitting = false;
      const errorNode = () => (selector ? root.querySelector(selector) : null);
      const showError = (message) => {
        const box = errorNode();
        if (box) {
          box.textContent = message;
          box.classList.remove("hidden");
        } else {
          toast(message, "error");
        }
      };
      const clearError = () => errorNode()?.classList.add("hidden");
      const submit = async () => {
        if (submitting) return;
        const form = root.querySelector("form");
        if (validate) {
          const message = await validate({ root, modal: root, form });
          if (message) {
            showError(message);
            return;
          }
        }
        clearError();
        submitting = true;
        try {
          await withBusy(root.querySelector(`#${submitId}`) || form || root, async () => {
            try {
              const result = await onSubmit({ root, modal: root, form, close: closeFn });
              if (result === false) return;
              closeFn();
              await onSuccess?.(result, { root, modal: root, close: closeFn });
              await refresh?.();
            } catch (error) {
              if (error?.code === "STALE_UPDATE") {
                await handleFormError(error, { close: closeFn, refresh });
                return;
              }
              showError(error?.message || "Speichern fehlgeschlagen.");
            }
          });
        } finally {
          submitting = false;
        }
      };

      root.querySelector(`#${submitId}`)?.addEventListener("click", (event) => {
        event.preventDefault();
        void submit();
      });
      const form = root.querySelector("form");
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        void submit();
      });
      onMount?.({ root, modal: root, form, close: closeFn, submit, showError, clearError });
    },
  });
  return { modal, close };
}
