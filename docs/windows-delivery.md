# Windows Delivery

This project ships as a Windows NSIS installer built by `electron-builder`.
The installed app includes Electron, the bundled frontend, encrypted backend
bytecode, Node dependencies, ffmpeg, bridge tools, and the license public key.
End users do not need Node.js and do not run `npm install`.

## One-Time Setup On The Build Machine

```powershell
npm install
npm run license:keys
```

Keep `license.private.pem` private. It is used only to issue activation codes
and is not packaged into the app.

## Build Installer

```powershell
npm run build:win
```

The installer is written to:

```text
dist_electron/HZ-WirelessCanvas-Setup-2.1.4.exe
```

## Activate A Customer Computer

1. Ask the customer to install and open the app.
2. The activation window shows a machine code like `HZC-ABCD-EFGH-IJKL-MNOP-QRST`.
3. Issue an activation code:

```powershell
npm run license:issue -- --machine HZC-ABCD-EFGH-IJKL-MNOP-QRST --customer "Customer Name" --days 365
```

4. Send the generated activation code to the customer.
5. The customer pastes it into the activation window. After successful activation,
   the app starts normally on that computer.

## Runtime Notes

The app bundles ffmpeg from `tools/ffmpeg-runtime`. Optional Python sidecar
runtimes are packed from `tools/remove-ai-watermarks-runtime` and
`tools/parsehub-pythonlibs` into `tools/runtime-archives` when those folders
contain real runtime files. If those folders only contain README files, the app
still installs and starts, but those optional features will ask for their
runtime when used.
