// A test module registering the arrangement `around-anchor` as the dining domain does
// (see `aroundAnchor` there, which the authoring layer may not import): each article of a
// slot group moves forward along its own facing and turns where it stands. Generic test
// code; no domain package.

import { type DomainModule, moveMembers } from "@space-model/core";

export const arrangements: DomainModule = {
  name: "test-arrangements",
  components: {},
  behaviours: [
    {
      type: "around-anchor",
      parse: () => ({ ok: true, params: {} }),
      moved(entity, model, _params, ask) {
        const forward = ask.forward ?? 0;
        return moveMembers(model, entity.id, (world) => ({
          position: [
            world.position[0] + ask.by[0] + forward * Math.sin(world.yaw),
            world.position[1] + ask.by[1],
            world.position[2] + ask.by[2] + forward * Math.cos(world.yaw),
          ],
          yaw: world.yaw + (ask.turn ?? 0),
        }));
      },
    },
  ],
};
