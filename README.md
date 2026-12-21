# Protect Domain (standalone)

A Chrome extension that holds or blocks the domains you list, in one Chrome profile. The list is behind a password. It needs no companion application.

- **Hold mode**: a listed site keeps loading for several minutes, then Chrome shows a connection error. The error does not say the site was blocked.
- **Block mode**: a listed site fails at once with "blocked".

Each domain has its own mode, and can also be set to **None**: it stays in the list but opens normally. Subdomains of a listed domain are included.

## Requirements

- Google Chrome 116 or later (or another Chromium browser of the same version, such as Edge or Brave)

There is nothing to build and there are no dependencies.

## Install

The extension is not on the Chrome Web Store, so you load it from a folder.

1. Get the files, either with Git:

   ```
   git clone https://github.com/albertjayson0421/protect-domain-standalone.git
   ```

   or by downloading the repository as a ZIP from GitHub (**Code › Download ZIP**) and extracting it.

2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder that contains `manifest.json`.

The manager page opens in a new tab. If it does not, click the Protect Domain icon in the toolbar (pin it from the puzzle-piece menu if it is hidden).

Keep the folder where it is: Chrome loads the extension from that folder each time it starts. If you move or delete it, the extension stops working.

## Set up

1. Create a password (8 to 128 characters). It cannot be recovered. If you forget it, you have to remove and reinstall the extension, and the list is lost.
2. Add the domains one at a time (at most 100): type a domain and press Enter or **Add**. Each add and remove is saved and applied at once.
3. Set each domain to **Hold**, **Block** or **None** with the buttons on its row. **Default mode** is the mode a newly added domain gets.
4. Reload any tabs of listed sites that are already open.

To cover incognito windows as well, open `chrome://extensions`, click **Details** on Protect Domain and turn on **Allow in Incognito**.

## Update

- With Git: run `git pull` in the folder, then click the reload button on the extension's card in `chrome://extensions`.
- With a ZIP: replace the files in the same folder, then click the reload button.

Your list and password are kept as long as you reload the extension from the same folder and do not remove it.

## Uninstall

Open `chrome://extensions` and click **Remove** on Protect Domain. This deletes the list, the activity history and the password. Use **Export** on the manager page first if you want to keep the list.

## Limits

- It covers only the Chrome profile it is installed in. Other profiles, Guest windows and other browsers are not affected.
- The password protects the manager page, not the extension. Anyone who can use this Chrome profile can turn the extension off or remove it in `chrome://extensions`, or change its stored settings with Chrome's developer tools.
- Hold mode sets Chrome's proxy configuration for the profile. If your network needs a proxy to reach the internet, or another extension or a policy controls the proxy, use Block mode.
- The activity history keeps the host name, the mode and the times of the latest 200 page and frame loads of listed domains. Paths and query strings are not stored.