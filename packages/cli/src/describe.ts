import type { Command, ConnectorRef, HistoryCommand } from "@space-model/core";

function ref(r: ConnectorRef): string {
  return `${r.entity}/${r.connector}${r.at ? ` [${r.at[0]}, ${r.at[1]}]` : ""}`;
}

/** A one-line description of a command, for history and error messages. */
export function describeCommand(command: Command | HistoryCommand): string {
  switch (command.type) {
    case "Undo":
    case "Redo":
      return command.type;
    case "CreateEntity":
      return `CreateEntity ${command.id}${command.instanceOf ? ` (${command.instanceOf})` : ""}`;
    case "AddToGroup":
      return `AddToGroup ${command.member} -> ${command.group}`;
    case "RemoveFromGroup":
      return `RemoveFromGroup ${command.member} <- ${command.group}`;
    case "Disconnect":
      return `Disconnect ${ref(command.from)} -> ${ref(command.to)}`;
    case "MoveEntity":
      return `MoveEntity ${command.entity} to [${command.transform.position.join(", ")}]${command.transform.yaw ? ` yaw ${command.transform.yaw}` : ""}`;
    case "ClearTransform":
      return `ClearTransform ${command.entity}`;
    case "SetContainer":
      return `SetContainer ${command.entity} -> ${command.container ?? "(none)"}`;
    case "SetSelectsFirst":
      return `SetSelectsFirst ${command.entity} ${command.selectsFirst ? "on" : "off"}`;
    case "SetArrangement":
      return `SetArrangement ${command.group} ${command.arrangement ?? "rigid"}`;
    case "SetParent": {
      const at = command.transform
        ? ` at [${command.transform.position.join(", ")}]${command.transform.yaw ? ` yaw ${command.transform.yaw}` : ""}`
        : "";
      return `SetParent ${command.entity} -> ${command.parent ?? "(none)"}${at}`;
    }
    case "Connect":
      return `Connect ${ref(command.from)} -> ${ref(command.to)}${command.along === undefined ? "" : ` at ${command.along} m`}`;
    case "Slide":
      return [command, ...(command.with ?? [])]
        .map(
          (m, i) =>
            `${i === 0 ? "Slide" : " and"} ${ref(m.from)} along ${ref(m.to)} to ${m.along} m`,
        )
        .join("");
    case "InstallCatalog":
      return `InstallCatalog ${command.catalog.name}`;
    case "AttachBehaviour":
      return `AttachBehaviour ${command.entity} ${command.behaviour.type}`;
    case "DetachBehaviour":
      return `DetachBehaviour ${command.entity} ${command.behaviour}`;
    case "DeleteEntity":
      return `DeleteEntity ${command.entity}`;
    case "SetSlotTypeArticle":
      return `SetSlotTypeArticle ${command.group} ${command.slotType} = ${command.article}`;
    case "SetSlotFollows":
      return `SetSlotFollows ${command.group} ${command.slot} ${command.follows ? "on" : "off"}`;
    case "SetDomainComponent":
      return command.value === undefined
        ? `SetDomainComponent ${command.entity} ${command.component} removed`
        : `SetDomainComponent ${command.entity} ${command.component} = ${JSON.stringify(command.value)}`;
  }
}
