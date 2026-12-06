#!/bin/bash
set -e

# Run PulseAudio as system daemon
adduser root pulse-access || true
pulseaudio -D --system --disallow-exit=1 --disable-shm=1 || true

# Wait for PulseAudio to start
sleep 3

# Load modules
pactl load-module module-null-sink sink_name=VirtualMic || true
pactl load-module module-virtual-source source_name=VirtualMic_Source master=VirtualMic.monitor || true

pactl set-default-source VirtualMic_Source || true
pactl set-default-sink VirtualMic || true

# Export PULSE_SERVER so root/chromium finds the system daemon
export PULSE_SERVER=unix:/var/run/pulse/native

# Run Chrome with a real display. Spotify Web Playback may report playback in
# headless mode while producing no PCM output.
export DISPLAY="${DISPLAY:-:99}"
Xvfb "$DISPLAY" -screen 0 1280x720x24 -nolisten tcp &
sleep 2

# Run the bot
npm start
