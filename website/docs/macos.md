# Monize for macOS

Monize for macOS is the whole of Monize in one application: the web application, its server and its PostgreSQL database run on your own Mac, behind an icon in the menu bar. Nothing else has to be installed first: no Docker, no Homebrew and no separate PostgreSQL.

Out of the box only this Mac can open it. You can let phones, tablets and other computers on your home network use it too, with one setting: see [Using Monize on Other Devices](#using-monize-on-other-devices). It is never reachable from the internet; for that, run the [Docker or Kubernetes installation](getting-started.md#installation) on a server instead. [What the Mac App Cannot Do](#what-the-mac-app-cannot-do) lists everything that follows from this.

---

## Download

**You need** a Mac with an M1 chip or later (Apple silicon) and macOS 13 or later. To check, open the Apple menu and choose **About This Mac**. Intel Macs are not supported; run the [Docker installation](getting-started.md#installation) on one of those.

| Channel | What it is | Where |
|---------|------------|-------|
| **Release** | The current Monize release. Recommended. | [Latest release](https://github.com/kenlasko/monize/releases/latest): download `Monize-<version>-arm64.dmg` under **Assets** |
| **Beta** | A preview of the next release. Less tested, so [back up](#backups-and-disaster-recovery) first. | [Releases page](https://github.com/kenlasko/monize/releases): the release marked **Pre-release** and named **Windows/macOS beta**. Download `Monize-<version>-arm64.dmg` under **Assets** |

Now and then the build for macOS fails, and a release or a beta comes out without a `.dmg` file. Take the newest release on the [Releases page](https://github.com/kenlasko/monize/releases) that has one.

---

## Installing

1. Open the downloaded `.dmg` file and drag **Monize** onto **Applications**.
2. Open Monize from Applications. The first time, macOS refuses, because Monize is not signed with an Apple certificate yet. Close the message.
3. Open **System Settings > Privacy & Security**, scroll down to the message about Monize and click **Open Anyway**. Confirm, with your password or Touch ID if macOS asks for it.
4. If macOS asks whether Monize may use **Monize Safe Storage** in your keychain, enter your Mac's password and click **Always Allow**. That item locks the passwords Monize uses for its own database.
5. The first start can take a few minutes while Monize creates its database. The window says what it is doing. If it reports that a step did not finish in time, click **Retry**.

When it is ready, the window opens on the sign-in page. Click **Sign up**: the first account you create becomes the administrator. Then continue with [First-Time Setup](getting-started.md#first-time-setup).

> [!IMPORTANT]
> The first time the window opens, Monize asks you to **save your recovery key**. Do it: export it to a file or copy it into a password manager, and keep it off this Mac. [The Recovery Key](#the-recovery-key) explains why.

---

## The Menu Bar Icon

Closing the window does not stop Monize: it keeps running behind its icon in the menu bar, so reminders and scheduled backups still happen. Click the icon for:

| Item | What it does |
|------|--------------|
| **Open Monize** | Opens the window. The Dock icon does the same. |
| **Open in browser** | Opens Monize in your default browser at `http://127.0.0.1:<port>`. |
| **Allow other devices on my network** | Lets phones, tablets and other computers on your home network open Monize (see [Using Monize on Other Devices](#using-monize-on-other-devices)). Off until you turn it on. |
| **Set up another device...** | Shows how to connect a phone, tablet or computer, with codes to scan. |
| **Backups...** | Chooses where copies of your backups go and when they are made (see [Copies in a Folder You Choose](#copies-in-a-folder-you-choose)). Reads **Backups need attention...** when one did not work. |
| **View logs** / **Show logs folder** | Shows the logs of the database, the server and the app, for troubleshooting. |
| **Show recovery key...** / **Export recovery key...** | Shows or saves the recovery key. |
| **Move data folder...** | Moves your data to another folder or drive (see [Where Your Data Lives](#where-your-data-lives)). |
| **Start Monize when I sign in** | Starts Monize in the menu bar, without a window, when you sign in to your Mac. |
| **Check for updates** | Looks for a newer version now. |
| **Quit Monize** | Stops the app, its server and its database. **Command-Q** does the same. |

The same items are in the **Monize** menu at the top of the screen while the window is in front, and in the window itself: click **?** in the top bar and choose **Desktop app menu**.

### Notifications

macOS does not show Monize's notifications yet, because the app is not signed with an Apple certificate. Reminders still arrive behind the bell in Monize. To get them outside it, [set up your phone](#using-monize-on-other-devices), install Monize on it and turn on push notifications there, or choose **Open in browser** and turn on push notifications in that browser.

---

## Using Monize on Other Devices

Monize can serve the phones, tablets and other computers on your home network. It is off until you turn it on, and it never makes Monize reachable from the internet.

### Turning It On

1. Click the menu bar icon and choose **Allow other devices on my network**, then **Allow**.
2. macOS may ask whether Monize may find devices on your local network, and whether it may accept incoming connections. Allow both.
3. The **Set up another device** window opens. Keep it open while you set up your first device.

Choosing the item again turns it off.

### Setting Up a Device

Each device has to trust Monize once, by installing Monize's certificate. It lets the device check that it is talking to your Mac, and keeps the connection encrypted. It is made for your installation and can never vouch for a website on the internet.

1. Connect the device to the same network as this Mac, not to a guest network.
2. Scan the first code in the window with the device's camera and download the certificate. You can also click **Save certificate...** and send the file to the device, for example by AirDrop.
3. Install it:
   - **iPhone and iPad:** open **Settings**, tap **Profile Downloaded** and install it. Then turn it on under **Settings > General > About > Certificate Trust Settings**. Both steps are needed.
   - **Android:** open **Settings** and search for *CA certificate* (usually under **Security > Encryption & credentials > Install a certificate**), then choose the downloaded `monize-root.crt`. Firefox needs [one more setting](windows.md#setting-up-a-device).
   - **Another Mac:** open the file to add it to Keychain Access, then open it there and set **Trust** to **Always Trust**.
   - **Windows:** open the file and choose **Install Certificate**, **Current User**, then **Trusted Root Certification Authorities**.
4. Scan the second code, or type the address the window shows (`https://monize.local:3382`) into the device's browser, and sign in as usual. From the browser's menu you can then install Monize as an app.

**If the browser warns that the connection is not secure, do not go past the warning.** The device does not trust the certificate yet: finish step 3 first. If you already went past it, see [Troubleshooting](#troubleshooting).

If the address does not open, try the others the window lists. A device can reach Monize only while this Mac is awake and Monize is running.

---

## Where Your Data Lives

Everything Monize keeps is in one folder of your Mac user account, `~/Library/Application Support/Monize`. To open it, choose **Go > Go to Folder...** in Finder and paste that path.

| Folder or file | Holds |
|----------------|-------|
| `pgdata` | The PostgreSQL database: every account, transaction and setting of every user. |
| `attachments` | Receipts, manuals and other files attached to transactions and warranties. |
| `backups` | Automatic backups (see [Backup and Restore](backup-and-restore.md#automatic-backups)). |
| `logs` | Log files. |
| `config.json` | The ports Monize uses and its passwords and keys, encrypted with a key in your Mac's keychain. |
| `shell` | The window's own browser profile: your saved sign-in, the [email address the sign-in page fills in](settings-and-security.md#keep-me-signed-in), caches. |

**Move data folder...** in the menu moves everything to another folder, for example on a second drive. Monize stops, copies the data, checks every file of the copy, switches to it and starts again; you sign in again afterwards. The old folder is kept until you choose to delete it. Use a drive that is always connected: Monize does not start while its data folder is missing. It cannot be a folder that iCloud Drive, OneDrive, Dropbox or a similar program keeps in sync: syncing the database's files while they change can damage them. For the same reason it cannot be in **Desktop** or **Documents**, which iCloud Drive can sync.

---

## The Recovery Key

Monize encrypts sensitive values in its database (two-factor sign-in secrets, AI provider keys, mailbox and storage credentials) with a key it creates on first start. A Docker installation sets the same key as `ENCRYPTION_KEY`. Your keychain keeps it locked to your Mac user account, so it is safe on this Mac, but it can be lost with it.

**Show recovery key...** and **Export recovery key...** in the menu give you a copy. Keep it in a password manager or on a USB drive somewhere safe, never on the same Mac, and never share it: anyone with the key and a copy of your database can read the encrypted values.

---

## Updates

Monize checks for a new version shortly after it starts, and whenever you choose **Check for updates**. It cannot install one by itself yet, because macOS allows that only to signed applications. Instead:

1. Choose **Get Monize** followed by the new version number in the menu. Your browser downloads it.
2. Quit Monize.
3. Open the downloaded file and drag **Monize** onto **Applications**. Choose **Replace**.
4. Open Monize. As on the first start, macOS asks for **Open Anyway** in **System Settings > Privacy & Security**, and may ask for the keychain again: choose **Always Allow**.

Your data stays where it is, and the new version updates your database on its first start. A release is only ever offered newer releases. A beta is offered the next beta or the next release, whichever is newer.

---

## What the Mac App Cannot Do

Monize for macOS runs the same application as a server installation, but on one Mac, for one user account, with no server settings to change.

| You cannot | What to do instead |
|------------|--------------------|
| Use Monize away from home, or from the internet | Run the [Docker or Kubernetes installation](getting-started.md#installation) on a server, and [restore your data](backup-and-restore.md#restoring-from-a-backup) into it. |
| Let other user accounts on this Mac use the same data | Create a Monize account for each person, or share with [Shared Access](shared-access.md). They sign in on their own device, or on this Mac under the user account that runs Monize. |
| Send email: password resets, invites, emailed notifications and backup copies | Use the notifications in Monize. An administrator sets other users' passwords directly. |
| Use [Emergency Access](emergency-access.md) | It needs email. Write down where your backups and your recovery key are and how to restore them, and leave that with someone you trust. |
| Sign in with single sign-on (OIDC) | Use a password with two-factor authentication. |
| Connect a mailbox to [Email Receipts](email-receipts.md) with **Connect with Google** or **Connect with Microsoft** | Connect Gmail [with an app password](email-receipts.md#gmail-with-an-app-password), or any [other IMAP server](email-receipts.md#any-other-imap-server). |
| Connect an AI client with **Add Connector** (OAuth) | Use a [personal access token and the local bridge](ai.md#option-2-personal-access-token--local-bridge) on this Mac, with the address **Open in browser** shows. |
| Sync a bank through Enable Banking with a production application | Use [SimpleFIN](settings-and-security.md#simplefin) or [file imports](importing-transactions.md). |
| Store backups in S3 storage chosen by the server, or set other server-wide defaults | [Choose a folder](#copies-in-a-folder-you-choose) for copies of your backups, or add your own [off-site S3 copy](backup-and-restore.md#off-site-copies). |

Everything else works as on a server: accounts, transactions, investments, budgets, reports, imports (including [Microsoft Money](importing-from-microsoft-money.md) and [Quicken](importing-from-quicken.md) files), rules, the AI assistant with your own provider, two-factor authentication, attachments, warranties, and backup and restore.

---

## Backups and Disaster Recovery

Your data is on one Mac, so a failed disk or a lost or stolen laptop loses it unless a copy exists somewhere else.

- **Keep in-app backups off this Mac.** An [in-app backup](backup-and-restore.md) holds one user's accounts, transactions, settings and attachments, and restores into any Monize: this Mac, a new one, a Windows PC or a server. Automatic backups land in the data folder, on the same disk as the database, so also [choose a folder](#copies-in-a-folder-you-choose) on another drive or in the cloud, or add an [off-site S3 copy](backup-and-restore.md#off-site-copies).
- **Save the recovery key** (see [above](#the-recovery-key)).
- **Time Machine** includes the data folder, but do not rely on it alone. The passwords in `config.json` open only with your keychain, so the folder by itself does not start on another Mac. If you copy the folder yourself, quit Monize first: a copy of a running database may not start.

### Copies in a Folder You Choose

Monize backs up every account by itself, into the `backups` folder on this Mac. It can also copy each backup to a folder you choose: another drive, or a folder that iCloud Drive, Dropbox or Google Drive looks after, so that a copy survives if this Mac is lost or breaks.

Monize asks for the folder when it opens, until you choose one. **Remind me later** closes the window until the next start, and **Don't ask again** stops the question. To open the window yourself, choose **Backups...** from the Monize icon.

![The Backups window](images/macos-backups.png)

- **Where:** **Choose folder...** picks the folder. Monize puts the copies in a folder named `Monize backups` inside it, with one folder for each person who has an account. Monize's own data folder is refused.
- **When:** every 6 or 12 hours, every day or every week, at the hour you pick. If Monize is not running then, the backup is made shortly after it next starts. This is the same schedule as under **Admin > Backups**.
- **Also back up when I quit Monize:** if anything changed since the last backup, Monize makes one before it closes. **Skip and quit** closes without waiting. No backup is made when the Mac shuts down, restarts or logs out with Monize still open; the next scheduled one covers it.
- **Back up now** makes a backup of every account and copies it, and **Open folder** shows the copies.

The copies are encrypted with each person's own Monize password, the one they had when the backup was made, and nobody can open them without it. People who sign in through another service set a backup password instead. A backup that is not encrypted yet is never copied; the window says so, and what to do. Neither is a backup that had to leave out some attachments.

Monize keeps as many copies as it keeps backups (see [Automatic Backups](backup-and-restore.md#automatic-backups)) and removes older ones. It never removes the newest, and never touches other files in the folder. To bring a copy back, use [Restoring from a Backup](backup-and-restore.md#restoring-from-a-backup).

### Recovering on a New Mac

1. Install Monize on the new Mac and sign up. The first account becomes the administrator.
2. Go to **Settings > Backup & Restore** and restore your most recent in-app backup file, for example from the `Monize backups` folder in your cloud folder (see [Restoring from a Backup](backup-and-restore.md#restoring-from-a-backup)). If it is encrypted, you need the password you set for it.
3. Each other user signs up again and restores their own backup.
4. Set up two-factor authentication again: sign-in secrets are not part of a backup.
5. Save the new installation's recovery key.

---

## Removing Monize

Quit Monize and drag it from Applications to the Trash. Your data stays, so if you install Monize again it picks up where you left off.

To remove the data as well, also delete `~/Library/Application Support/Monize`, and the folder you moved your data to if you moved it. This cannot be undone, so export a backup first if you may want it later.

---

## Troubleshooting

| Problem | What to do |
|---------|------------|
| macOS says it could not verify Monize, or will not open it | Close the message, then choose **Open Anyway** in **System Settings > Privacy & Security**. The button is there for about an hour after you tried to open Monize; open it again if it has gone. |
| macOS keeps asking about **Monize Safe Storage** | Choose **Always Allow**, not **Allow**. It can ask again after an update. |
| Monize asks to be moved to the Applications folder | It was opened from the downloaded file. Choose **Move and open**. |
| **Check for updates** says there is no update to install yet | The newest version has no macOS download. The version you have keeps working; try again later. |
| *"Monize has a new address"* | Another program took the port Monize used. Monize moved to a free one and keeps it from now on; update any bookmarks and AI client settings. |
| *"The database is damaged"* | Click **Repair...**. Monize shows the newest automatic backup and, if you agree, puts the damaged database aside and starts with an empty one. Sign up again, then [restore the backup](backup-and-restore.md#restoring-from-a-backup). Anything entered after that backup is missing. Nothing is deleted: the damaged database stays in the data folder, in a folder whose name starts with `pgdata.damaged`. If other devices on your network could connect, that is turned off; turn it on again after you have signed up. |
| *"Your Monize data is in a folder that ... keeps in sync"* | Choose **Move data folder...** and pick a folder that is not synced. To keep backups in the synced folder, choose it under [**Backups...**](#copies-in-a-folder-you-choose). |
| Monize does not start after the data folder was moved | The drive holding it is not connected. Connect it and start Monize again. |
| A phone cannot open `https://monize.local:3382` | Try the IP address the **Set up another device** window lists. If no address opens, check that the phone is on the same network, that Monize is on under **System Settings > Privacy & Security > Local Network** (macOS 15 and later), and that the firewall under **System Settings > Network** does not block it. |
| The phone says the connection is not private or not secure | It does not trust the certificate yet: go through [Setting Up a Device](#setting-up-a-device) again. On an iPhone, check **Certificate Trust Settings**. If you went past this warning before, clear all of that browser's data and open the address again. |
| Anything else | **View logs** in the menu. When you report a problem, include `main.log` and `backend.log` from the logs folder. |
