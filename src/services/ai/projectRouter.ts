import type { RouterLike } from '@/services/content/generate';

/** Router whose calls all belong to one project: its settings, budget and usage, whatever project is open on screen. */
export function projectRouter(router: RouterLike, projectId?: string): RouterLike {
  if (!projectId) return router;
  return { generate: (req, ...rest) => router.generate({ ...req, projectId }, ...rest) };
}
