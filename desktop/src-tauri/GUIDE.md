# BeBoss Desktop Quick Start Guide

Welcome to BeBoss Desktop - your retail operations command center!

## What's New in Version 1.2.0

• **Powerful Setup Wizard** - Automated system configuration
• **Enhanced Installer** - Modern Windows 11 NSIS with dependency checks  
• **Offline-First Architecture** - Work without internet, sync when connected
• **Encrypted Database** - AES-256 encryption for all local data
• **Real-time Sync** - Automatic bidirectional sync with Android POS

## Getting Started

### 1. Sign In
Enter the registered BeBoss shop owner username, Rwanda phone number and owner password. Normal desktop sign-in does not send an OTP.

For an existing shop that has not yet linked a Supabase Auth password, choose **First time? Set up or reset desktop password**. BeBoss sends one SMS to verify the registered owner phone, then saves a password for desktop authentication. The Android password remains local and is not copied to or compared by the cloud; enter the same value manually if you want both devices to use the same password.

### 2. Sync Your Shop
After the owner session and desktop device are approved, BeBoss loads the latest complete, signed shop snapshot from Supabase and opens the dashboard. This includes the records already synchronized by Android and other shop terminals:
- Product catalogue and inventory
- Customers, credit balances and payments
- Sales and sale items
- Purchases and stock transfers
- Branches, staff and shop profile data

Phone records that have not reached the cloud yet remain on the phone. After login and cloud bootstrap, BeBoss automatically looks for one paired Android phone on the same Wi-Fi or hotspot. When exactly one authenticated phone is found, desktop reads its signed snapshot and merges it with cloud records through the encrypted outbox and conflict-resolution pipeline; the phone is read-only and is never overwritten. This background phone recovery does not block the dashboard when the phone is offline or unreachable. If multiple paired phones are found, or automatic recovery cannot complete, open **Sync Hub**, choose **Discover phone**, select the correct phone, review its signed preview and choose **Import / merge** to retry.

### 3. Connect Android Terminal
For the best experience, sync your Android BeBoss app with this desktop:
1. Open Android app → Settings → Shop Devices
2. Generate a pairing code
3. Enter the code in Desktop → POS Terminals

## Key Features

### Point of Sale
- Product search with barcode scanner support
- Split tender (Cash + Mobile Money + Card + Credit)
- Customer debt tracking
- Receipt preview and printing (ESC/POS and PDF)

### Inventory Management
- Product catalog with cost/margin tracking
- Stock levels and low-stock alerts
- Purchase ledger and supplier tracking
- Branch-to-branch stock transfers

### Customer Management
- Customer profiles with credit limits
- Debt balance and payment history
- Purchase history per customer

### Reports & Analytics
- Daily sales summary
- Revenue and profit tracking
- Product performance reports
- 14-day demand forecasting

### Multi-Branch Operations
- Branch management
- Staff role assignments
- Device pairing and monitoring
- Cross-branch stock transfers

## Offline Mode

BeBoss works offline! When the internet is unavailable:
- All sales and inventory changes are queued locally
- Encrypted SQLite database stores pending transactions
- Automatic sync resumes when connection returns
- Conflict resolution preserves data integrity

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl + K` | Command palette |
| `Ctrl + N` | New sale |
| `Ctrl + P` | Print receipt |
| `Ctrl + S` | Save changes |
| `Ctrl + R` | Refresh sync |
| `F11` | Fullscreen |

## Data & Security

- **Encryption**: All local data encrypted with AES-256
- **Keyring**: Secure credential storage using OS keyring
- **Sync Security**: TLS 1.3, signed snapshots, HMAC verification
- **Backup**: Export .bbbackup files for disaster recovery

## Troubleshooting

### WebView2 Missing
BeBoss requires Microsoft Edge WebView2 runtime. Download from:
https://developer.microsoft.com/en-us/microsoft-edge/webview2/

### Sync Issues
1. Check internet connection
2. Click "Refresh" in the top toolbar
3. Check Sync Hub for error details

### Performance Tips
- Close unused browser tabs to free memory
- Use wired ethernet for faster sync
- Regularly export backups

## Support

• Website: https://beboss.rw
• Email: support@beboss.rw
• Phone: +250 7XX XXX XXX

---

© 2024 BeBoss Retail Operations. All rights reserved.
Version 1.2.0
