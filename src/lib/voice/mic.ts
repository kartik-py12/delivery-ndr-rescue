// Browser audio processing for the caller's microphone. On laptop speakers the mic hears the
// agent's voice; the browser's echo canceller removes it before it reaches the agent, and noise
// suppression and gain control keep the caller clear. Voice isolation is used where the browser has it.
export const MIC_CONSTRAINTS = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, voiceIsolation: true } as const;
