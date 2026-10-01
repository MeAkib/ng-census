import { RouterModule } from '@angular/router';
import { LegacyGuard } from './legacy-guard';

/**
 * The NgModule form, with a guard Angular deprecated in v15.1. canLoad only
 * stops the bundle downloading; canMatch decides whether the route matches at
 * all, so the router can fall through to another route.
 */
export const legacyRouting = RouterModule.forChild([
  {
    path: 'reports',
    canLoad: [LegacyGuard],
    title: 'Reports',
    loadChildren: () => import('./reports.routes').then((m) => m.reportsRoutes),
  },
]);
