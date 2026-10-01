import { provideRouter, withComponentInputBinding } from '@angular/router';

/** A root config with nothing to report: input binding on, wildcard present. */
export const modernConfig = {
  providers: [
    provideRouter(
      [
        {
          path: 'items/:id',
          title: 'Item',
          loadComponent: () => import('./bound.component').then((m) => m.BoundComponent),
        },
        { path: '**', redirectTo: 'items/1' },
      ],
      withComponentInputBinding(),
    ),
  ],
};
