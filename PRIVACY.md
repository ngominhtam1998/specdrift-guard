# Privacy Policy — SpecDrift Guard

**Effective Date:** December 4, 2026  
**Developer / Vendor:** Ngo Minh Tam (`ngominhtam1998@gmail.com`)  
**Repository:** https://github.com/ngominhtam1998/specdrift-guard

## 1. 100% Runs on Atlassian Architecture
SpecDrift Guard runs exclusively on Atlassian Forge (`nodejs22.x`). The app makes **zero external network requests**, operates **zero external servers**, and sends **zero customer data** outside Atlassian's hosted cloud infrastructure.

## 2. Data Accessed & Stored
- **Jira & Confluence Read/Write (`read:jira-work`, `write:jira-work`, `read:page:confluence`, `write:page:confluence`):** Used strictly on-demand inside your Atlassian tenant to compare Jira acceptance criteria against linked Confluence specifications, detect circular blocker links, and optionally post formatted Release Readiness checklists when requested by a user.
- **App Storage (`storage:app` / `@forge/kvs`):** Stores lightweight Release Gate audit summary snapshots (project key, risk score, drift counts, and timestamps) strictly inside Atlassian's tenant-isolated Forge Key-Value Storage.

## 3. Data Retention, Deletion & Contact
All stored snapshots are scoped to your Atlassian site and deleted automatically when the app is uninstalled. For privacy or security inquiries, contact `ngominhtam1998@gmail.com`.
