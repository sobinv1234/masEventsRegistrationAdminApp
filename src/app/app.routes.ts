import { Routes } from '@angular/router';
import { AdminDashboard } from './admin-dashboard/admin-dashboard';
import { Registration } from './boardGameRegistration/registration';
import { MembershipRenewalForm } from './membership-renewal/membership-renewal';
import { MembershipRenewalsDashboard } from './membership-renewals-dashboard/membership-renewals-dashboard';
import { ContactDetailsForm } from './contact-details/contact-details';
import { ContactDetailsDashboard } from './contact-details-dashboard/contact-details-dashboard';
import { DashboardHome } from './dashboard-home/dashboard-home';
import { XmasNewyearRegistration} from './xmasnewyear-registration/xmasnewyear-registration';
import { XmasNewyearDashboard} from './xmasnewyear-dashboard/xmasnewyear-dashboard';
import { NewMembership } from './new-membership/new-membership';
import { ResetPassword } from './admin-auth/reset-password';
import { PublicHome } from './public-home/public-home';

export const routes: Routes = [
  { path: '', component: PublicHome },
  { path: 'board-games', component: Registration },
  { path: 'membership-renewal', component: MembershipRenewalForm },
  { path: 'contact-details', component: ContactDetailsForm },
  { path: 'new-membership', component: NewMembership },
  { path: 'admin/reset-password', component: ResetPassword },
  { path: 'admin', component: DashboardHome },
  { path: 'admin/board-games', component: AdminDashboard },
  { path: 'admin/renewals', component: MembershipRenewalsDashboard },
  { path: 'admin/contact-details', component: ContactDetailsDashboard },
  { path: 'christmas-new-year', component: XmasNewyearRegistration},
  { path: 'admin/christmas-new-year', component: XmasNewyearDashboard},
  { path: '**', redirectTo: '' },
  ];
