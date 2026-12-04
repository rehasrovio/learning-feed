import { createVercelHandler } from './vercel-function.js';

/** Entry of the Vercel Function bundle (`vite build --mode vercel`, see vite.config.ts). */
export default createVercelHandler(process.env);
