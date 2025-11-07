import { Timestamp } from 'firebase/firestore';

export interface Employee {
  id: string;
  username: string;
  role: 'admin' | 'employee';
  doorIds: string[];
}

export interface Door {
  id: string;
  name: string;
  location: string;
}

export interface TimeEntry {
  id: string;
  employeeId: string;
  doorId: string;
  entryTime: Timestamp;
  exitTime?: Timestamp;
}

export interface AccessLog {
  id: string;
  employeeId: string;
  doorId: string;
  timestamp: Timestamp;
  accessGranted: boolean;
}
