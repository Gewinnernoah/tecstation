const KIOSK_WINDOW_NAME = "tec-kiosk";
const KIOSK_LOCK_KEY = "tec-kiosk-locked";
let kioskLockedMemory = false;

function isKioskWindow() {
  if (typeof window === "undefined")
    return false;
  return window.name === KIOSK_WINDOW_NAME || Boolean(window.opener && !window.opener.closed);
}

function readKioskLocked() {
  try {
    if (typeof sessionStorage !== "undefined")
      return sessionStorage.getItem(KIOSK_LOCK_KEY) === "1";
  } catch {}
  return kioskLockedMemory;
}

function setKioskLocked(locked) {
  const value = Boolean(locked);
  kioskLockedMemory = value;
  try {
    if (typeof sessionStorage !== "undefined") {
      if (value)
        sessionStorage.setItem(KIOSK_LOCK_KEY, "1");
      else
        sessionStorage.removeItem(KIOSK_LOCK_KEY);
    }
  } catch {}
  return value;
}

function isKioskLocked() {
  return readKioskLocked();
}

function openKioskWindow() {
  if (typeof window === "undefined")
    return false;
  const url = `${location.pathname}#/kiosk`;
  try {
    const win = window.open(url, KIOSK_WINDOW_NAME, "popup=yes,width=1440,height=960");
    if (win) {
      try {
        win.focus();
      } catch {}
      return true;
    }
  } catch {}
  location.hash = "#/kiosk";
  return false;
}

function exitKiosk(options = {}) {
  if (typeof window === "undefined")
    return false;
  if (isKioskLocked())
    return true;
  const closeWindow = isKioskWindow() || Boolean(options.closeWindow);
  if (closeWindow) {
    try {
      window.close();
    } catch {}
    if (window.closed)
      return true;
    setTimeout(() => {
      try {
        if (window.closed)
          return;
        if (typeof options.onBlocked === "function")
          options.onBlocked();
        else
          location.hash = "#/dashboard";
      } catch {}
    }, 150);
    return true;
  }
  location.hash = "#/dashboard";
  return false;
}

export { KIOSK_LOCK_KEY, KIOSK_WINDOW_NAME, exitKiosk, isKioskLocked, isKioskWindow, openKioskWindow, readKioskLocked, setKioskLocked };
