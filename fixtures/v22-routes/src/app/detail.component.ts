import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

/**
 * The pattern this rule exists for: reaching into ActivatedRoute for values
 * the router can hand over as inputs.
 */
@Component({
  selector: 'app-detail',
  template: `<p>detail</p>`,
})
export class DetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly id = this.route.snapshot.paramMap.get('id');
  readonly code = this.route.snapshot.queryParamMap.get('code');
  readonly resolved = this.route.snapshot.data;

  back(): void {
    // Not a route-state read: input binding cannot replace relative navigation.
    void this.router.navigate(['..'], { relativeTo: this.route });
  }
}
