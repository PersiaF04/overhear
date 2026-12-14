// Voice-over script for the launch film. `at` is the cue in seconds on the
// 82 s timeline in index.html; `until` is the latest the line may still be
// speaking (the next cue or the shot's cut). voice.mjs checks every clip fits.
export const lines = [
  { at: 0.5, until: 2.9, text: "Great ideas die in meetings." },
  { at: 2.9, until: 6.0, text: "Someone says the brilliant thing... and it's gone." },
  { at: 6.2, until: 11.3, text: "Meet Overhear. It listens to the room, and turns your talk into a working app." },
  { at: 11.4, until: 18.0, text: "Open a room. Everyone joins. Just talk. Overhear is already listening." },
  { at: 18.1, until: 25.3, text: "Every idea, every decision, every to-do lands in the notes, as you say it." },
  { at: 25.4, until: 33.7, text: "And a team of agents is listening too. Sketcher draws the screen before the idea goes cold, then waits for your yes." },
  { at: 33.9, until: 43.1, text: "Say yes... and watch the canvas draw itself. Live. In front of the whole room." },
  { at: 43.2, until: 51.3, text: "Architect maps how it all fits together, in one picture." },
  { at: 51.4, until: 59.8, text: "Change your mind? Just say it, and it redraws on the spot." },
  { at: 60.0, until: 68.3, text: "By the end, the whole room is one sharp brief: notes, sketches and every decision." },
  { at: 68.4, until: 71.4, text: "And then... it builds the app." },
  { at: 71.5, until: 77.0, text: "From meeting talk to a live page, before the meeting's even over." },
  { at: 77.2, until: 81.6, text: "Overhear. Talk it into existence. Get it on GitHub today." },
];
