import type { Routes } from '@angular/router';
import { canReadOrders } from './guards';

/**
 * A child configuration. No wildcard here on purpose: a ** in a child config
 * swallows paths meant for its siblings, so the rule must not ask for one.
 */
export const featureRoutes: Routes = [
  {
    path: 'list',
    title: 'Orders',
    canActivate: [canReadOrders],
    loadComponent: () => import('./list.component').then((m) => m.ListComponent),
  },
];
