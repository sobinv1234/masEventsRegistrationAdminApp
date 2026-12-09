import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-xmasnewyear-registration',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './xmasnewyear-registration.html',
  styleUrls: ['./xmasnewyear-registration.scss']
})
export class XmasNewyearRegistration {

  memberId: string = '';
  fullName: string = '';
  mobileNumber: string = '';
  email: string = '';

  paidAttendees: number = 1;
  childrenUnder5: number = 0;

  readonly ticketPrice: number = 20;

  paymentReference: string = '';
  paymentConfirmed: boolean = false;

  get totalHeadcount(): number {
    return this.paidAttendees + this.childrenUnder5;
  }

  get totalAmount(): number {
    return this.paidAttendees * this.ticketPrice;
  }

}
