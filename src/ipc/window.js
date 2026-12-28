"use strict";

// The title bar's own buttons, since the window has no frame.
function registerWindowHandlers(ipcMain, context) {
  ipcMain.handle("window:toggle-always-on-top", () => {
    const { mainWindow, settings } = context;
    settings.alwaysOnTop = !mainWindow.isAlwaysOnTop();
    mainWindow.setAlwaysOnTop(settings.alwaysOnTop);
    settings.save();
    return { alwaysOnTop: settings.alwaysOnTop, ok: true };
  });

  ipcMain.handle("window:minimize", () => {
    context.mainWindow.minimize();
  });

  ipcMain.handle("window:toggle-maximize", () => {
    const { mainWindow } = context;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return { maximized: mainWindow.isMaximized() };
  });

  ipcMain.handle("window:close", () => {
    context.mainWindow.close();
  });
}

module.exports = { registerWindowHandlers };
