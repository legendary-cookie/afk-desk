# Security policy

Please do not post Microsoft tokens, proxy credentials, private access links, signing keys, or server secrets in a public issue.

For a security vulnerability, use GitHub's private vulnerability reporting feature for this repository. Include reproduction steps, affected versions, and the expected impact. Do not test against accounts or servers you do not own or have permission to access.

AFK Desk never needs a Microsoft password. Authentication uses Microsoft's device-code flow, and credentials should remain in application-private storage.

## Where sign-in data is kept

- **Desktop:** Microsoft, Xbox and Minecraft tokens are encrypted with OS credential protection (Electron `safeStorage` — Windows Data Protection API or macOS Keychain) in owner-only files under the profile's `profiles` folder. Proxy passwords and notification secrets are encrypted the same way. If encryption is unavailable (for example a Linux desktop without a keyring), tokens are kept as plain JSON readable only by your user, and an encrypted file that can no longer be read is replaced.
- **Headless server and Docker:** the same data is encrypted with AES-256-GCM using `secret.key` in the data folder, or `AFKDESK_SECRET_KEY` from the environment. Keep the key outside the data volume if backups of that volume may be shared.
- **Android:** tokens stay in the app's private storage, which other apps cannot read; backups are disabled (`allowBackup="false"`). Proxy passwords are kept in the Android Keystore.
