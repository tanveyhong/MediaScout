# Media Scout Companion

Load this folder as an unpacked extension in Edge or Chrome during development:

1. Open `edge://extensions` or `chrome://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked**.
4. Select this folder.
5. Open the companion popup, click **Connect**, then click **Allow** in Media Scout.
6. Keep Media Scout open and play a supported public video, including YouTube watch pages.

The extension talks only to Media Scout on this computer (`127.0.0.1`). It reports a page when
media is found on it, when it is a supported page or on one of your authorized domains, or when
you ask for a capture. Other pages you visit are not reported.

When **Browser** is selected on a captured item, Media Scout queues a local command and the
companion opens that direct media URL in the connected browser session. Browser cookies and
tokens remain inside the browser and are never copied into Media Scout.
