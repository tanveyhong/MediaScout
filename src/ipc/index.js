"use strict";

const { registerDownloadHandlers } = require("./downloads");
const { registerExtensionHandlers } = require("./extension");
const { registerMaintenanceHandlers } = require("./maintenance");
const { registerMediaHandlers } = require("./media");
const { registerSettingsHandlers } = require("./settings");
const { registerWindowHandlers } = require("./window");

// Everything the window can ask of the main process, as named in preload.js.
function registerIpcHandlers(ipcMain, context) {
  registerDownloadHandlers(ipcMain, context);
  registerExtensionHandlers(ipcMain, context);
  registerMaintenanceHandlers(ipcMain, context);
  registerMediaHandlers(ipcMain, context);
  registerSettingsHandlers(ipcMain, context);
  registerWindowHandlers(ipcMain, context);
}

module.exports = { registerIpcHandlers };
