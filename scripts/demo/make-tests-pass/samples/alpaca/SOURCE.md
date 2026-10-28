# Alpaca switch samples

From [kbsim](https://github.com/tplai/kbsim) by Thomas Lai, MIT licensed (LICENSE.md here),
`src/assets/audio/alpaca/` at commit `ba103f3b0afa9dab80447aa2e7e2ed80b6bd80e4`, chosen by the human
for bw-vqgf. Converted from the original MP3s (44.1kHz mono) to 48kHz mono 16-bit WAV with
`ffmpeg -i <in>.mp3 -ac 1 -ar 48000 -c:a pcm_s16le <out>.wav`; nothing else changed.

`press/GENERIC_R0`..`R4` are the five letter rows (R0 the number row, R4 the bottom row);
`press/` and `release/` each have their own BACKSPACE, ENTER and SPACE.
