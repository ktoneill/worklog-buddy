# Security and privacy

Worklog Buddy is an independent desktop application. Report security issues privately to the maintainer using GitHub's private vulnerability reporting facility if enabled; never attach live credentials, real worklogs, calendar URLs, screenshots of employer settings, or customer data to a public issue.

- Jira API and Tempo API credentials and published calendar URLs are stored in the operating system keychain.
- Calendar data can contain sensitive details. People and event bodies are opted out of automation views by default.
- The local MCP endpoint is bound to loopback; use only trusted local clients. It is not an internet-facing service or a substitute for operating system account isolation.
- MCP can stage local proposals, but worklog submissions require review in the desktop app. Use the built-in synthetic demo to evaluate the app without live accounts.
- Custom pet images are stored locally in the application profile. Do not commit personal images or profile backups.
- This project is a portfolio showcase, not a certified enterprise security product. Review integration permissions and dependencies in your own environment before connecting a real account.
