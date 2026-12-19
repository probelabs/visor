// Capture before dotenv and check-level env overrides. Only the runner may
// choose a trusted policy, never a checkout's .env or an AI step's env block.
export const hostSkillPolicy = process.env.VISOR_SKILL_POLICY;
