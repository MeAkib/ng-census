import type { Routes } from '@angular/router';
import { featureRoutes } from './feature.routes';

function buildAdminRoutes(): Routes {
  return [];
}

/**
 * Routes assembled at runtime. Three entries cannot be read statically, and
 * the run reports them as dynamicRoutes so the gap in coverage is visible.
 */
export const dynamicRoutes: Routes = [
  { path: 'static', component: class {}, title: 'Static' },
  ...featureRoutes,
  ...buildAdminRoutes(),
];
