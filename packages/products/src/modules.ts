// Domain code bundled with clients and the server: the domain modules their editors are
// created with, and the domains' actions and descriptions. Clients reach domains only
// through this package. See "Domains register their own components and behaviours" in
// the spec.

import { architectureModule } from "@space-model/architecture";
import { type DomainModule, referenceModule } from "@space-model/core";
import { diningModule } from "@space-model/dining";
import { kitchenModule } from "@space-model/kitchen";
import { legsModule } from "@space-model/legs";

export * from "@space-model/architecture";
export {
  arrangeSlotGroups,
  unarrangedSlotGroups,
} from "@space-model/dining";

/** Every domain module, for each editor a client or the server creates. */
export const domainModules: readonly DomainModule[] = [
  architectureModule,
  diningModule,
  kitchenModule,
  legsModule,
  referenceModule,
];
