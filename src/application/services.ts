import { AuditService } from "./audit/audit-service.js";
import { JobService } from "./jobs/job-service.js";
import { BookingService } from "./jobs/booking-service.js";
import { MaterialService } from "./products/material-service.js";
import { ProductService } from "./products/product-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";

export interface Services {
  materials: MaterialService;
  products: ProductService;
  jobs: JobService;
  bookings: BookingService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork): Services {
  return {
    materials: new MaterialService(uow),
    products: new ProductService(uow),
    jobs: new JobService(uow),
    bookings: new BookingService(uow),
    audit: new AuditService(uow),
  };
}
