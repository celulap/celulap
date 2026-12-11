# Celulap privacy policy (draft)

_Last updated: December 2026. This is a starting template. Have it reviewed by a lawyer for the regions where you operate (for example GDPR in the EU/UK, CCPA in California, COPPA if children may use the service)._

## The short version
- We **can't see your screen, keyboard or files.** They travel directly and encrypted between the two computers.
- We store the **minimum** needed for your account to work.
- We **don't sell, share or analyze** your data. There are no ads and no trackers.
- You can **delete your account** at any time.

## What we store
| Data | Why | How long |
|---|---|---|
| Username | So you can sign in | Until you delete your account |
| Password **hash** (scrypt + salt) | To check your password without storing it | Until you delete your account |
| Sign-up date (day only) | Basic account record | Until you delete your account |

## What we do NOT store
- Screen images, video, keystrokes, mouse movements or files
- Who connected to whom, or when (session pairing happens in memory and is gone when the session ends)
- Your IP address, unless it trips a security trap (see below)
- Analytics, cookies or advertising IDs

## Security log
To protect users from attackers, if an address touches one of our security traps (for example a fake admin page, or a login attempt on a fake "admin" account), we record that address, the time and the trap in a security log. Normal use never triggers these traps. Entries are deleted automatically after **30 days**, and blocks expire after 24 hours.

## What the administrator can see
The person running this Celulap server has an admin panel. It shows usernames, sign-up dates, who is online, and which two usernames are in a live session right now (kept in memory only, never saved), so they can stop abuse. The administrator can disable, sign out, reset or delete accounts. They **cannot** see your password, your screen, your keystrokes or your files.

## Session codes
Codes are random, single-use, kept in server memory only, and expire after 10 minutes.

## Connection helpers (STUN/TURN)
To connect two computers, your device may contact a STUN server (by default Google's public STUN). This shares your public IP address with that server. If a direct connection isn't possible, traffic may pass through a TURN relay that we operate. TURN relays only see encrypted data and can't decrypt it.

## On your device
- Your sign-in token is kept in memory for the app session and is removed when you close the app or tab.
- Session history is **off by default**. If you turn it on, it stays only on that device.
- "Calm mode" on our website is remembered on your device only.

## Donations
Donations are processed by PayPal on PayPal's website. We never receive your card details. PayPal's privacy policy applies to that payment.

## Your rights
You can access, correct (change password) or delete your data from **Account** inside the app. For other requests, contact: **privacy@YOUR-DOMAIN** (replace this before publishing).

## Children
Celulap isn't directed at children under 13.

## Changes
We'll post changes here and update the date above.
