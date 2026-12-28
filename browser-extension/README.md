# Media Scout Companion

Sends the videos you watch to Media Scout, the desktop app, on this computer.

## Install

1. Open `edge://extensions`, `chrome://extensions` or `opera://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked**, and select the companion folder that comes with the installed
   app: `%LOCALAPPDATA%\Programs\Media Scout\resources\app.asar.unpacked\browser-extension`
   (**Settings → Extension → Open folder** in Media Scout opens it). Load this repository
   folder instead only while working on the companion.
4. Open the companion popup, click **Connect**, then click **Allow** in Media Scout.

When Media Scout updates, it asks the companion to reload, which loads the new version from
the app's folder.

## Use

- **Play a video** on a supported site and it goes to Media Scout's Shelf. **Send videos I
  play** in the popup turns this off.
- **The popup** shows the page and the media found on it. Send the page or one media link to
  Media Scout, copy a link, preview it, or save it with the browser. When Media Scout is
  closed, **Open Media Scout** starts it (the installed app only).
- **Right-click** a link, a video or the page: _Send … to Media Scout_.
- **Alt+Shift+M** sends the page. Change it on the browser's keyboard shortcuts page.
- The toolbar icon shows ✓ on a tab whose page Media Scout received, and ! when it could not
  use it.

## Privacy

The extension talks only to Media Scout on this computer (`127.0.0.1`). It reports a page when
media is found on it, when it is a supported page or on one of your authorized domains, or when
you send it yourself. Other pages you visit are not reported. Browser cookies and tokens stay
in the browser and are never copied into Media Scout.

When **Browser** is selected on a captured item, Media Scout queues a local command and the
companion opens that direct media URL in the connected browser session.
