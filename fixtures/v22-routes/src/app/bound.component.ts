import { Component, input } from '@angular/core';

/** The modern form: the router sets these, so no router dependency at all. */
@Component({
  selector: 'app-bound',
  template: `<p>{{ id() }}</p>`,
})
export class BoundComponent {
  readonly id = input<string>();
  readonly code = input<string>();
}
