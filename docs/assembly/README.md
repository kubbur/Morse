# Build your own Morse paddle

Build the two-lever, 3D-printed paddle featured in The Shack. The assembly manual also covers the passive converter for a Mac’s 3.5 mm headset jack.

## Latest paddle kit

<!-- paddle-kit:begin -->
**Hardware v1.1**

- [Printable kit (OBJ)](morsefull-v1.1.obj)
- [Illustrated assembly manual (PDF)](Morse-Paddle-v1.1-Assembly-Manual.pdf)
<!-- paddle-kit:end -->

[View the paddle and Mac audio converter on Printables](https://www.printables.com/model/1940160-morse-paddle-v11-dual-lever-cw-key)

## Printed paddle and converter

<p>
  <img src="photos/morse-paddle-v1.1.jpg" alt="Assembled yellow dual-lever Morse paddle, with the converter and cable behind it" width="380">
  <img src="photos/mac-audio-converter-v1.1.jpg" alt="Yellow Mac audio converter showing its 3.5 mm plug and paddle socket" width="380">
</p>

## V1.1 build notes

[V1.1 print plate (OBJ)](morsefull-v1.1.obj) · [V1.1 illustrated manual (PDF)](Morse-Paddle-v1.1-Assembly-Manual.pdf)

The supplied v1.1 plate is already oriented for printing. The plate includes seven core pieces and three optional, recommended additions: the top piece, bottom piece and handle.

PETG is recommended. PLA should also work. Print each piece with 4–6 walls (perimeters) for a solid feel. Example slicer settings are 0.20 mm layer and first-layer height, 6 perimeters, 6 top solid layers and 8 bottom solid layers.

### Assemble and test v1.1

1. Check the hardware list on sheet 1 and identify the printed pieces on sheet 2.
2. Use sheets 3–5 for the assembled view, fit checks, switch placement and paddle wiring. The screws should grip the body snugly and pass freely through the arm holes. Each arm-to-paddle joint should fit snugly. Glue is optional and recommended at that joint.
3. Follow sheet 6 to lightly sand the handle, finger paddles and rough exposed edges to a comfortable feel. If using the optional bottom piece and handle, glue the bottom piece to the main body first, then glue the handle to the body. Glue the optional paddle lid only after the continuity and functional tests pass.
4. Use sheets 7–10 for the converter and its tests. Test both paddles before gluing the converter lid.

## Use the paddle in Morse

- **Morse for Mac.** In **Settings → Input**, select **Audio converter (3.5 mm)**. Release both paddles during calibration, then open **TX** to test dit and dah.
- **Morse in a browser.** Run the [Morse Paddle companion](../../Source/Integration.md) on the same Mac. Enter `https://morse.kubbur.digital` in the companion and select **Link**. In the [Morse web trainer](https://morse.kubbur.digital/), choose **Audio converter (3.5 mm)** as the key input, then select **Connect Morse Paddle** in **TX**.
- **VBand USB.** If you use a VBand USB adapter, select **VBand USB adapter** as the key input.

## Original files

[Original printable kit (OBJ)](../../morsefull.obj) · [Original assembly manual (PDF)](DIY-Morse-Paddle-and-Mac-Converter-Guide.pdf)

## Publish a new paddle kit

1. [Create a draft release](https://github.com/kubbur/Morse/releases/new) from `main` with a hardware tag such as `paddle-v1.2`. Attach one OBJ and one PDF to the draft.
2. Open [Update latest paddle kit](https://github.com/kubbur/Morse/actions/workflows/paddle-kit.yml), choose **Run workflow**, and enter the draft tag. This publishes the hardware draft with GitHub's Latest setting off for that release, then updates both links above.

A hardware release published directly also refreshes the guide. With GitHub CLI, use `gh release create` with `--latest=false`. The guide selects the highest published hardware version with both files. To refresh the links from existing releases, run the workflow with the draft tag blank.
