# Desktop packaging and signing

The public showcase initially distributes source rather than historical installer binaries.

Build fresh packages with the relevant `npm run dist:mac`, `dist:win`, or `dist:linux` script on that platform. Before distributing packages, test them against synthetic data, check their contents, and publish checksums.

macOS Developer ID signing and notarization and Windows Authenticode signing require separate publisher credentials. Unsigned builds do not have an independently verifiable publisher identity. Prefer building from source or using a properly signed release; don't disable operating system security controls for untrusted downloads.

For future signed CI releases, use GitHub Actions secrets, never repository files or logs. The release workflow currently explicitly disables macOS identity auto-discovery for unsigned builds. Configure and verify signing before publishing signed artifacts.
