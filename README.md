# Morse

Morse code listening and sending practice for Mac, Windows, Debian and the web.

[Open the web app](https://morse.kubbur.digital/) · [Latest release](https://github.com/kubbur/Morse/releases/latest) · [Project page](https://kubbur.github.io/Morse/)

## Downloads

| File | Download |
| --- | --- |
| **Morse for Mac 1.1.9** | [Apple Silicon](https://github.com/kubbur/Morse/releases/download/morse-v1.1.9/Morse-1.1.9-mac-arm64.zip) · [Intel](https://github.com/kubbur/Morse/releases/download/morse-v1.1.9/Morse-1.1.9-mac-x64.zip) |
| **Morse for Windows 1.1.9** | [Windows x64 ZIP](https://github.com/kubbur/Morse/releases/download/morse-v1.1.9/Morse-1.1.9-windows-x64.zip) |
| **Morse for Debian 1.1.9** | [Debian amd64 package](https://github.com/kubbur/Morse/releases/download/morse-v1.1.9/Morse-1.1.9-debian-amd64.deb) |
| **Paddle and converter assembly guide** | [Latest printable kit and illustrated manual](docs/assembly/#latest-paddle-kit) |

**Mac** requires macOS 13 or later. Unzip the download and move **Morse.app** to **Applications**. These builds are signed ad hoc. If macOS asks for approval, follow [Apple’s instructions](https://support.apple.com/en-us/102445).

**Windows** users should extract the whole ZIP into a writable folder and run **Morse.exe**. Windows may warn that the executable is unsigned. **Debian** users can install the .deb with their package manager.

Morse saves progress on your device and works offline. Open **Saved progress** to check sync and leaderboard sharing. Google and passkey sign-in require the matching website with accounts enabled. [Release notes](desktop/RELEASE.md)

## Using a paddle

Open Morse and go to **Settings → Input**. Choose your adapter.

- **Audio converter (3.5 mm)** uses the Mac’s headset input. Quit the old Morse Paddle app if it is running, allow Microphone access and release both paddles during calibration.
- **VBand USB adapter** uses left Control for dit and right Control for dah. Use **Swap dot and dash contacts** if needed.

Open **TX** to practise. Enable **Write in the focused app** in Settings if you want to type in other applications.

The separate Morse Paddle companion is still available for the browser trainer. [Morse Paddle 1.4.0](https://github.com/kubbur/Morse/releases/download/morse-v1.0.0/Morse-Paddle-Mac.zip) · [Companion setup](Source/Integration.md)

## Hardware

The [v1.1 print files and build guide](docs/assembly/) cover the paddle and passive converter. The illustrated manual shows the supplied print orientation, switch placement, pivot fit, wiring and checks. Test the converter before gluing the lid.

## Source

- [`desktop/`](desktop/) — trainer source, tests and Mac packaging. [Build instructions](desktop/README.md).
- [`Source/`](Source/) — native paddle engine and standalone companion. [Companion build instructions](Source/README.md).
- [Trainer source ZIP](https://github.com/kubbur/Morse/releases/download/morse-v1.1.9/Morse-1.1.9-source.zip) · [Website update ZIP](https://github.com/kubbur/Morse/releases/download/morse-v1.1.9/Morse-1.1.9-web.zip).
