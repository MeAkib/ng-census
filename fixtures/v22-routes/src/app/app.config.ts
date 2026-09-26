import { provideRouter } from '@angular/router';
import { adminGuard } from './guards';
import { HomeComponent } from './home.component';
import { LegacyGuard } from './legacy-guard';
import { UserResolver } from './user-resolver';

/**
 * The root configuration, written inline where provideRouter is called.
 * Only a root config needs a ** wildcard — and this one has none.
 */
export const appConfig = {
  providers: [
    provideRouter([
      // Eager: the component is in the initial bundle whether it is used or not.
      { path: '', component: HomeComponent, title: 'Home' },

      // Eager and untitled.
      { path: 'about', component: HomeComponent },

      // Lazy and titled: nothing to report.
      {
        path: 'orders',
        title: 'Orders',
        loadComponent: () => import('./orders.component').then((m) => m.OrdersComponent),
      },

      // Lazy, but through an NgModule.
      {
        path: 'admin',
        canActivate: [LegacyGuard, adminGuard],
        loadChildren: () => import('./admin.module').then((m) => m.AdminModule),
      },

      // A layout route: renders nothing itself, so no title is expected.
      {
        path: 'reports',
        children: [
          {
            path: 'monthly',
            title: 'Monthly',
            resolve: { user: UserResolver },
            loadComponent: () => import('./monthly.component').then((m) => m.MonthlyComponent),
          },
        ],
      },

      // A redirect has nothing to title and nothing to load.
      { path: 'old-home', redirectTo: '', pathMatch: 'full' },
    ]),
  ],
};
