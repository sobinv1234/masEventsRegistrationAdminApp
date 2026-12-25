import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  {
    path: 'admin',
    renderMode: RenderMode.Client
  },
  {
    path: 'admin/board-games',
    renderMode: RenderMode.Client
  },
  {
    path: 'admin/renewals',
    renderMode: RenderMode.Client
  },
  {
    path: 'admin/contact-details',
    renderMode: RenderMode.Client
  },
  {
    path: 'admin/christmas-new-year',
    renderMode: RenderMode.Client
  },
  {
    path: 'christmas-new-year',
    renderMode: RenderMode.Client
  },
  {
    path: 'admin/christmas-new-year',
    renderMode: RenderMode.Client
  },
  {
    path: '**',
    renderMode: RenderMode.Prerender
  }
];
