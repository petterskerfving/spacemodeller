// Core API types, agreed in docs/spec.md ("Core API, phase 1").

export type EntityId = string;
/** A type at a version, such as "shelf@1". */
export type TypeRef = string;
export type Vec3 = readonly [x: number, y: number, z: number];

/** Metres, float64. Rotation is yaw (radians about the vertical axis) for now. */
export interface Transform {
  position: Vec3;
  yaw?: number;
}

/** A transform with its yaw given: an upright frame in the world or relative to another. */
export type Frame = Required<Transform>;

/** Plain JSON data, as stored in the log. */
export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

export interface ConnectorRef {
  entity: EntityId;
  connector: string;
  /** Integer lattice coordinates [column, row], for connectors on a lattice. */
  at?: readonly [column: number, row: number];
}

export interface ConnectorKind {
  /** Connector kinds this kind can be mated with. */
  readonly matesWith: readonly string[];
  /**
   * The one way a part mated with a connector of this kind comes away from it, for a
   * kind that holds a part in every other way, as a brick's studs do (the owner, 17 Dec
   * 2026, see "When do mated parts separate?" in the spec): `up`, as a stud lets the
   * brick on it go; `down`, as the tube under a brick lets the brick under it go; or
   * `facing`, the way the connector's frame faces, as a hole lets a pin go. Optional:
   * without it, a mated part comes away any way, as furniture does.
   */
  readonly releases?: "up" | "down" | "facing";
}

/**
 * Data a domain package hands to the core. Plain JSON-serialisable data, never code:
 * connector kinds with compatibility rules, and part types with connectors and behaviours.
 * Only the top level is fixed; the inner shapes are defined with types and connectors.
 */
export interface Catalog {
  readonly name: string;
  /** A name for people, such as "Storage", that a client may head the catalog's items with. */
  readonly label?: string;
  readonly connectorKinds: Readonly<Record<string, ConnectorKind>>;
  readonly types: readonly CatalogType[];
  /** Recurring arrangements of articles (see "Templates" in the spec). */
  readonly templates?: readonly CatalogTemplate[];
  /** Advice on how parts stand to each other (see "Checks" in the spec). */
  readonly checks?: readonly CatalogCheck[];
  /** Articles that may be exchanged for each other (see "Exchanging articles" in the spec). */
  readonly exchangeGroups?: readonly CatalogExchangeGroup[];
  /** Kinds of row, which parts that line up form (see "Rows are entities" in the spec). */
  readonly rowTypes?: readonly CatalogRowType[];
}

/**
 * A kind of row, such as the kitchen's base sections (see "Rows are entities" in the
 * spec): a row is a group entity naming it (`rowType`), its parts' parent. Its
 * behaviours are the row's own; `members` are the behaviours each part carries while it
 * is in such a row, which hand the events that concern the row up to it (`handsUp`).
 * Both are defined together, so they stay in step.
 */
export interface CatalogRowType {
  /** Versioned id, such as "kitchen/base-row@1". */
  readonly id: TypeRef;
  readonly label?: string;
  /** Behaviours of the row entity. */
  readonly behaviours?: readonly BehaviourSpec[];
  /** Behaviours every part in a row of this type carries, beside its own. */
  readonly members?: readonly BehaviourSpec[];
}

/**
 * Types that may be exchanged for each other, such as the dining chairs: an article of any
 * of them may become an article of any other where it stands. Plain data; nothing in the
 * code names a group. A type may be in several groups.
 */
export interface CatalogExchangeGroup {
  /** Versioned id, such as "dining-chairs@1". */
  readonly id: TypeRef;
  /** A name for people, such as "Dining chairs". */
  readonly label?: string;
  /** The types in the group, installed or in the same catalog. */
  readonly types: readonly TypeRef[];
}

/**
 * Advice, never a refusal: parts of one category at least so far from parts of another,
 * or from the ends of the line they stand on, such as a stove from a sink. Plain data;
 * nothing in the code names a check. The authoring layer works out what breaks it.
 */
export interface CatalogCheck {
  /** Versioned id, such as "sink-stove-apart@1". */
  readonly id: TypeRef;
  /** What to do, for people, such as "Keep at least 60 cm of worktop between a sink and a stove." */
  readonly advice: string;
  readonly spacing: CheckSpacing;
}

/**
 * Parts of category `from` at least `atLeast` metres, edge to edge along the line they
 * stand on, from parts of category `to` on that line, or with `toLineEnd` from its ends.
 */
export interface CheckSpacing {
  readonly from: string;
  readonly to?: string;
  readonly toLineEnd?: true;
  readonly atLeast: number;
}

/**
 * A recurring arrangement, such as a dining set: slots that articles of given categories
 * fill, placed as a whole as a group. Plain data; nothing in the code names a template.
 */
export interface CatalogTemplate {
  /** Versioned id, such as "dining-set@1". */
  readonly id: TypeRef;
  readonly label?: string;
  /**
   * Flat tags, as on a type, by which a placed template fits another template's slot
   * when nested in it, such as ["lounge"] (see "The last slices of the card" in the spec).
   */
  readonly categories?: readonly string[];
  readonly slots: readonly TemplateSlot[];
  /** The slot whose article anchors the arrangement: dragging it moves the whole group. */
  readonly anchor?: string;
  /**
   * Metres from the anchor's footprint on the floor within which an article stays in the
   * group or joins it. Leaving and joining by distance need both this and `anchor`.
   */
  readonly joinDistance?: number;
  /**
   * Whether an article in the group moves and turns on its own, as a chair in a dining
   * set does. False holds the members where they are, so the group moves only as a whole,
   * as a bookcase's side panels do. True when left out.
   */
  readonly membersMoveAlone?: boolean;
  /**
   * What the template says about some of its slot types, by slot type, such as how the
   * chairs round a table move together (see "Moving a whole slot type" in the spec).
   */
  readonly slotTypes?: Readonly<Record<string, TemplateSlotType>>;
}

/** What a template says about one of its slot types. */
export interface TemplateSlotType {
  /**
   * The arrangement its slot group takes: the name of a registered behaviour whose `moved`
   * lifecycle function moves the group's articles together, such as `around-anchor`, which
   * the dining domain registers. Left out, the slot group takes `rigid`.
   */
  readonly arrangement?: string;
}

export interface TemplateSlot {
  /** Unique within its template. */
  readonly id: string;
  /** An article fits the slot when its type has any of these categories. */
  readonly categories: readonly string[];
  /**
   * The article that fills the slot when the template is placed, or a template whose set
   * fills it, nested (a slot with a `transform` only); without one it starts empty.
   */
  readonly fill?: TypeRef;
  /**
   * Where the slot's article stands, relative to the template's origin. A slot has
   * exactly one of `transform` and `on`.
   */
  readonly transform?: Transform;
  /**
   * The slot's article stands on the top of another slot's article instead, such as a
   * plant on a dining table (see "Mating slots" in the spec).
   */
  readonly on?: SlotOn;
  /**
   * The slot type it shares with slots holding the same kind of article, such as the
   * chairs around a table; replacing a slot type's article replaces it in all of them.
   * Without one, the slot is a slot type of its own (named by its id).
   */
  readonly slotType?: string;
}

/** Where a mating slot's article stands: on the top of the host slot's article. */
export interface SlotOn {
  /** The host slot; not itself an `on` slot. */
  readonly slot: string;
  /** Metres along the top's `direction` from its start, as a mate stores it. */
  readonly along: number;
  /** Metres along the top's `up` from its start. */
  readonly up: number;
  /** Radians, relative to the top; 0 when left out. */
  readonly yaw?: number;
}

export interface CatalogType {
  /** Versioned id, such as "shelf@1". */
  readonly id: TypeRef;
  readonly label?: string;
  /** Flat tags such as "chair" or "dining-chair"; template slots allow articles by them. */
  readonly categories?: readonly string[];
  readonly connectors?: readonly ConnectorDef[];
  /**
   * An axis-aligned box in the part's local axes, spanning [min, min + size] from the
   * part's origin; `min` defaults to [0, 0, 0], a box from the origin at its corner. A
   * part with its origin at the bottom centre has min [-w/2, 0, -d/2]. It turns with the
   * part's yaw. Used by behaviours such as no-overlap.
   */
  readonly envelope?: { readonly size: Vec3; readonly min?: Vec3 };
  /**
   * A part that lies flat on the floor, such as a rug: no-overlap lets it overlap any
   * part but another flat one (see "The last slices of the card" in the spec).
   */
  readonly flat?: boolean;
  /** Behaviours that apply to every instance of this type. */
  readonly behaviours?: readonly BehaviourSpec[];
  /**
   * Makes the part line up with others in a run along a line, such as kitchen sections
   * along a wall (see "Runs along a line" in the spec): its connector mated with the line
   * (`back`) and the point connectors on its sides where neighbours mate (`left` and
   * `right`, as seen facing its front).
   */
  readonly run?: RunConnectors;
  /**
   * Makes the part line up with others in a row entity of a row type (see "Rows are
   * entities" in the spec): the row type it forms or joins, and its connectors as `run`
   * names them. A type gives `run` or `row`, not both.
   */
  readonly row?: PartRow;
  /**
   * Other rows the part lines up in beside its `row`, each by connectors of its own, such
   * as a wall cabinet that hangs in a wall row and stands in a base row (see "A second way
   * to line up" in the spec). What it is mated by says which one counts. Their connectors
   * may be ones a domain module derives.
   */
  readonly otherRows?: readonly PartRow[];
}

/** What a part type says of the rows it forms: its row type and its connectors. */
export interface PartRow extends RunConnectors {
  /** The row type, in the same catalog or installed before. */
  readonly type: TypeRef;
  /**
   * The connector it stands on a floor by in this row, where no line holds its back. Only
   * needed in `otherRows`, to tell which row a part standing so lines up in.
   */
  readonly bottom?: string;
}

/** The connectors of a part that lines up in a run along a line, by name. */
export interface RunConnectors {
  readonly back: string;
  readonly left: string;
  readonly right: string;
  /**
   * Where the back connector goes up a surface it is hung on, in metres from the
   * surface's start, when nothing else says: such as the top line of a row of wall
   * cabinets. Only parts that hang on a surface need it.
   */
  readonly up?: number;
}

/** A behaviour attached as data: its registry key and its parameters. */
export interface BehaviourSpec {
  readonly type: string;
  readonly [param: string]: unknown;
}

/**
 * A behaviour implementation, kept in a registry in the core. Implementations must be
 * pure and deterministic, so a client's preview and the server's verdict agree.
 */
export interface Behaviour<P = unknown> {
  type: string;
  /** Reads the parameters of an attached spec, or says what is wrong with them. */
  parse(
    spec: BehaviourSpec,
  ): { ok: true; params: P } | { ok: false; error: string };
  /**
   * Commands to run first, in the same step, before the command is adjusted and applied,
   * or a refusal of it; the command then runs on the model they leave. Such as a part of a
   * row turning a corner cutting the seam towards the corner before it slides away from
   * it (see "Seventh slice" under "Rows are entities" in the spec).
   */
  prepare?(command: Command, entity: Entity, model: Model, params: P): Reaction;
  /** Adjusts the command before it is validated, for example snapping a position. */
  adjust?(command: Command, entity: Entity, model: Model, params: P): Command;
  /**
   * Violations of the (adjusted) command, judged against the model before it applies.
   * `after` is where things end up once the command and the follow-on commands of every
   * behaviour's reactions are done, for a behaviour that judges the result as a whole,
   * such as parts let in at a row's seam while the rest shifts along (decided with the
   * owner 16 Dec 2026).
   */
  validate?(
    command: Command,
    entity: Entity,
    model: Model,
    params: P,
    after: Model,
  ): Violation[];
  /**
   * Follow-on commands after the command applied; `model` includes its effect, and
   * `before` is the model the command applied to, such as to know where parts stood
   * before a mate that placed them was cut. Or a refusal of the command, where the
   * behaviour cannot follow it through.
   */
  react?(
    command: Command,
    entity: Entity,
    model: Model,
    params: P,
    before: Model,
  ): Reaction;
  /**
   * A lifecycle function (see "Components with lifecycle functions" in the spec): called
   * when `entity` is about to be deleted, and only for it, with the model as it still
   * is. Its commands run first, while the entity and its mates are there, so it can let
   * go of what it holds through commands others already react to, or delete what goes
   * with it; then the entity is deleted. Or a refusal of the delete. It must not delete
   * `entity` itself.
   */
  deleted?(entity: Entity, model: Model, params: P): Reaction;
  /**
   * A lifecycle function (see "Components with lifecycle functions" in the spec): called
   * when `entity` is about to be transformed as `ask` says, before anything is sent, for
   * each entity that moves. It names what else moves with it, such as a row raised
   * straight up its wall taking its whole row; none if nothing does. Called again for
   * what it names, until nothing more is added (`Editor.moving`).
   */
  transformed?(
    entity: Entity,
    model: Model,
    params: P,
    ask: TransformAsk,
  ): readonly EntityId[];
  /**
   * A lifecycle function (see "Components with lifecycle functions" in the spec): called
   * when `entity` moves in a transform as `ask` says, before anything is sent, for an
   * entity whose place is not one the landing moves, such as a plane, whose place is its
   * offset. The commands that move it, or a refusal; none (`undefined`) leaves it to the
   * landing.
   */
  moved?(
    entity: Entity,
    model: Model,
    params: P,
    ask: TransformAsk,
  ): Reaction | undefined;
  /**
   * Whether `command`, about `entity`, concerns the group `entity` is in, which it then
   * hands up to it (see "A part hands its events up to its row" in the spec): the core
   * calls the `member` lifecycle function of that group's behaviours, its group before
   * the command and its group after it alike. `model` includes the command's effect;
   * `before` is the model it applied to. A part's member behaviour says it; nothing is
   * handed up unless one does.
   */
  handsUp?(
    command: Command,
    entity: Entity,
    model: Model,
    params: P,
    before: Model,
  ): boolean;
  /**
   * A lifecycle function of a group's behaviour: called when a member hands `command`
   * up (`handsUp`), after the command and the member's own reactions applied (`model`),
   * with the model before it (`before`). Follow-on commands, or a refusal of the
   * command, as `react` gives.
   */
  member?(
    command: Command,
    member: Entity,
    group: Entity,
    model: Model,
    params: P,
    before: Model,
  ): Reaction;
}

/**
 * How an entity is asked to be transformed: moved by `by`, along its own front by
 * `forward`, turned by `turn`, or any of them at once.
 */
export interface TransformAsk {
  /** How far it moves, in the world (metres). */
  readonly by: Vec3;
  /** How far it turns, anticlockwise seen from above (radians). */
  readonly turn?: number;
  /**
   * How far it moves forward, along its own front (metres), negative backwards. What
   * forward is for a group is its arrangement's to say: for chairs round a table, each
   * along its own facing, in towards the table (see "Moving a whole slot type" in the
   * spec). A group whose arrangement does not say refuses it.
   */
  readonly forward?: number;
}

/**
 * What a behaviour does after a command (see `Behaviour.react`): follow-on commands, or
 * the command refused, as where a row cannot close up behind a part leaving it.
 */
export type Reaction =
  | readonly Command[]
  | { readonly refuse: readonly Violation[] };

/**
 * A named connector on a part type. Two connected connectors have coinciding frames,
 * so the catalog chooses frames (position and yaw, in the part's local axes) to make
 * parts end up facing the right way.
 */
export interface ConnectorDef {
  readonly name: string;
  /** Key of a connector kind in the catalog. */
  readonly kind: string;
  readonly frame: Transform;
  /**
   * A required connector counts as a gap, in the incomplete status, until it has a mate.
   * `"when-available"` counts it only while the model has a connector it could mate
   * with, such as a room's wall–floor junction for a kitchen section's back: optional
   * where there is none. Not allowed on a lattice.
   */
  readonly required?: boolean | "when-available";
  /**
   * Names another connector of the same type whose requirement this one meets once it
   * has a mate: a hood held by a stove's line needs no wall (see "Connectors that stand
   * in for another" in the spec). Not on a line, surface or lattice, and never itself.
   */
  readonly instead?: string;
  /**
   * How many mates it takes, a whole number from 1: a stove's hood line takes one hood.
   * `Connect` refuses one more (`connector-full`). Without it a line or surface takes any
   * number and a point is counted as full once mated (see "How many a connector holds"
   * in the spec). Not on a lattice or a guide.
   */
  readonly holds?: number;
  /**
   * Marks a guide that is never mated: it only lines parts up while they are placed or
   * moved, such as a wall cabinet over the base section below it (see "Guides" in the
   * spec). Never required, and never standing in for another.
   */
  readonly snap?: boolean;
  /**
   * Makes this a lattice of connectors addressed by integer `at: [column, row]`
   * (0 <= column < columns, 0 <= row < rows). The connector at [column, row] sits at
   * `frame.position + (0, row * pitch, column * pitch)` in the connector's own frame
   * axes, so the offset turns with `frame.yaw`.
   */
  readonly grid?: {
    readonly pitch: number;
    readonly columns: number;
    readonly rows: number;
  };
  /**
   * Makes this a linear connector: a line that point connectors mate with anywhere along
   * it (see "Linear connectors" in the spec). Not allowed with `grid` or `required`.
   */
  readonly line?: ConnectorLine;
  /**
   * Makes this a surface connector: a surface that point connectors mate with anywhere
   * along and up it, such as a wall above its junction with the floor (see "Surface
   * connectors" in the spec). Not allowed with `line`, `grid` or `required`.
   */
  readonly surface?: ConnectorSurface;
}

/**
 * A surface from a connector's frame position, spanned by `direction` and `up` (in the
 * part's local axes, neither zero, not parallel). A point connector mated with it sits
 * `along` metres along `direction` and `up` metres along `up` from the start, and takes the
 * frame's yaw, so what is mated stays upright. `ends` bound it along, as a line's do, and
 * `upEnds` up; either may be left out for no bound. A derived surface may have
 * `Infinity` as its upper `upEnds`, such as a wall with no ceiling yet. On a level
 * surface (both directions horizontal), such as the top of a table, the point may also be
 * turned on it by the mate's `yaw`, relative to the surface's frame.
 */
export interface ConnectorSurface {
  readonly direction: Vec3;
  readonly up: Vec3;
  readonly ends?: readonly [number, number];
  readonly upEnds?: readonly [number, number];
}

/** One mate slid along a line: see the `Slide` command. */
export interface SlideMove {
  from: ConnectorRef;
  to: ConnectorRef;
  along: number;
  /** On a surface, the new place up it; left out, the part keeps its height. */
  up?: number;
  /** On a level surface, the new yaw on it; left out, the part keeps its yaw on it. */
  yaw?: number;
}

/**
 * A line from a connector's frame position along `direction` (in the part's local axes,
 * any length but not zero; it may climb). Without `length` or `ends` it runs without end
 * both ways; with `length` it spans 0..length metres; with `ends` it spans `ends[0]` to
 * `ends[1]` metres along it, either side of its start, as a wall's junction does between
 * its corners. A point connector mated with it sits `along` metres from the start and
 * takes the frame's yaw, so what is mated stays upright. `usual` is how far along it
 * something goes where nothing says how far (metres), such as a wall cabinet 55 cm over
 * the worktop of the base section that guides it: where click to add offers a place on it
 * (see "Click to add" in the spec). A move or a drag never uses it.
 */
export interface ConnectorLine {
  readonly direction: Vec3;
  readonly length?: number;
  readonly ends?: readonly [number, number];
  readonly usual?: number;
}

export type Command =
  | {
      type: "CreateEntity";
      id: EntityId;
      label?: string;
      instanceOf?: TypeRef;
      /** Relative to `parent` when one is given, which then requires it. */
      transform?: Transform;
      /** The entity it is spatially in. */
      container?: EntityId;
      /** The entity it moves with. */
      parent?: EntityId;
      /** Makes it a group placed from this template; not allowed with `instanceOf`. */
      template?: TypeRef;
      /**
       * Makes it a row of this row type (see "Rows are entities" in the spec); not
       * allowed with `instanceOf` or `template`.
       */
      rowType?: TypeRef;
      /** See `Components.selectsFirst`. */
      selectsFirst?: true;
      /** Domain components by namespaced name, each read by its module (see `DomainModule`). */
      ext?: Readonly<Record<string, Json>>;
    }
  /**
   * Sets a domain component on an entity, such as `architecture/plane`, read by the
   * module that owns it; without `value` the component is removed.
   */
  | {
      type: "SetDomainComponent";
      entity: EntityId;
      component: string;
      value?: Json;
    }
  /** Adds a member, filling `slot` of the group's template when given. */
  | { type: "AddToGroup"; group: EntityId; member: EntityId; slot?: string }
  /** Takes a member out of a group, emptying its slot. Its parent and transform are left as they are. */
  | { type: "RemoveFromGroup"; group: EntityId; member: EntityId }
  /** Puts an entity in a container, or takes it out of its container when omitted. */
  | { type: "SetContainer"; entity: EntityId; container?: EntityId }
  /**
   * Marks an entity selected first (see `Components.selectsFirst`), or takes the mark
   * away when `selectsFirst` is omitted.
   */
  | { type: "SetSelectsFirst"; entity: EntityId; selectsFirst?: true }
  /**
   * Sets the arrangement of a slot group (see `Components.arrangement`), or takes it away
   * when `arrangement` is omitted, so the group takes `rigid`.
   */
  | { type: "SetArrangement"; group: EntityId; arrangement?: string }
  /**
   * Gives an entity a transform parent, or makes it independent when omitted. `transform`
   * is its new transform relative to the parent (or the world); without it the entity
   * keeps its world position.
   */
  | {
      type: "SetParent";
      entity: EntityId;
      parent?: EntityId;
      transform?: Transform;
    }
  /**
   * `from` is the part being placed; `to` is the side already in place. `along` is
   * required when one side is a linear connector, and refused otherwise.
   */
  | {
      type: "Connect";
      from: ConnectorRef;
      to: ConnectorRef;
      along?: number;
      /** Metres up a surface connector; required when one side is a surface, refused otherwise. */
      up?: number;
      /**
       * The point side's yaw on a level surface connector, relative to the surface's frame
       * (radians); left out, none. Refused unless one side is a level surface.
       */
      yaw?: number;
    }
  /** Removes the mate between two connectors, given in either order. */
  | { type: "Disconnect"; from: ConnectorRef; to: ConnectorRef }
  /**
   * Moves an existing mate with a linear connector to `along` metres from the line's
   * start: the part slides along the line. The two connectors are given in either order.
   * `with` slides other mates in the same command, so that behaviours such as no-overlap
   * judge only where they all end up: parts that touch on both sides, such as a row of
   * wall cabinets between a fridge and a hood, can move along together.
   */
  | ({
      type: "Slide";
      /** Further mates slid in the same command, each as a Slide of its own. */
      with?: readonly SlideMove[];
    } & SlideMove)
  /**
   * Gives an entity a new transform: relative to its parent if it has one, otherwise in the
   * world. Everything placed from it follows.
   */
  | { type: "MoveEntity"; entity: EntityId; transform: Transform }
  /**
   * Takes away an entity's own transform: it is then placed by its mates, or, with none,
   * is unplaced. Such as a loose part that comes to hang on another by a mate.
   */
  | { type: "ClearTransform"; entity: EntityId }
  /**
   * Sets the article of a slot type of a group placed from a template: its slot group's
   * article; accepted, recording nothing, for a slot type alone in its slot.
   */
  | {
      type: "SetSlotTypeArticle";
      group: EntityId;
      slotType: string;
      article: TypeRef;
    }
  /**
   * Whether the article in a slot follows its slot type: moves it into the type's slot
   * group, or out of it into the set. Nothing for an empty slot or a lone slot type.
   */
  | { type: "SetSlotFollows"; group: EntityId; slot: string; follows: boolean }
  /** Makes a catalog's types and connector kinds available to the model. */
  | { type: "InstallCatalog"; catalog: Catalog }
  /** Attaches a behaviour to an entity, replacing one of the same type (that configures it). */
  | { type: "AttachBehaviour"; entity: EntityId; behaviour: BehaviourSpec }
  | { type: "DetachBehaviour"; entity: EntityId; behaviour: string }
  /**
   * Removes an entity, its mates on both sides and its group memberships. Parts that
   * rested on it stay where their other mates hold them, or become unplaced.
   */
  | { type: "DeleteEntity"; entity: EntityId };

export interface Violation {
  code: string;
  message: string;
  entity?: EntityId;
}

/** What an entity is follows from its components. */
export interface Components {
  label?: string;
  /** Relative to `parent` if there is one, otherwise to the world (an anchored entity). */
  transform?: Transform;
  /** Spatial containment: the one entity this one is in, such as a space or storey. */
  container?: EntityId;
  /** Transform parenting: the one entity this one moves with. */
  parent?: EntityId;
  /** The type this entity is an instance of. */
  instanceOf?: TypeRef;
  /** Logical membership: the entities in this group. */
  members?: readonly EntityId[];
  /** On a group: the template it was placed from. */
  template?: TypeRef;
  /** On a group with a template: the member filling each slot. A slot not here is empty. */
  slots?: Readonly<Record<string, EntityId>>;
  /**
   * On a slot group (see "A slot type is a group in the model" in the spec): the slot
   * type whose following articles it holds, in the set that is its parent.
   */
  slotType?: string;
  /** On a slot group: its slot type's current article, the one its articles follow. */
  article?: TypeRef;
  /**
   * On a slot group: the registered behaviour whose `moved` lifecycle function moves its
   * articles together, from its template's `slotTypes`; left out, `rigid`.
   */
  arrangement?: string;
  /**
   * On a row (see "Rows are entities" in the spec): its row type, whose behaviours it
   * carries, and whose `members` behaviours its parts carry.
   */
  rowType?: TypeRef;
  /** Mates this entity takes part in, recorded on both sides. */
  mates?: readonly Mate[];
  /** Behaviours attached to this entity itself, after those of its type. */
  behaviours?: readonly BehaviourSpec[];
  /**
   * On a group of the parent tree: a click on what moves with it selects the group
   * first, and nothing above it, then what was clicked (see "Select a group first, then
   * drill down" in the spec). A client's choice of what to select; no rule reads it.
   */
  selectsFirst?: true;
  /**
   * Domain components by namespaced name, such as `architecture/plane`, each owned by a
   * domain module. Replaced as a whole by a `set` change.
   */
  ext?: Readonly<Record<string, Json>>;
}

/**
 * A connector a domain module derives from an entity's components, such as an edge's
 * junction. Its frame is in the entity's local axes, as a catalog connector's is.
 */
export interface DerivedConnector {
  readonly name: string;
  /** Key of a connector kind in an installed catalog. */
  readonly kind: string;
  readonly frame: Transform;
  /** Makes it a linear connector, as on a catalog connector. */
  readonly line?: ConnectorLine;
  /** Makes it a surface connector, as on a catalog connector. */
  readonly surface?: ConnectorSurface;
  /** As on a catalog connector: a gap in the incomplete status until it has a mate. */
  readonly required?: boolean | "when-available";
  /** As on a catalog connector: the connector it stands in for once mated. */
  readonly instead?: string;
}

/**
 * What a domain hands the core: its components, behaviours, derived connectors and
 * placement (see "Domains register their own components and behaviours" in the spec).
 * Code, not data: an editor is created with the modules it needs, and the model it keeps
 * carries them. Everything in a module is pure and deterministic.
 */
export interface DomainModule {
  /** Such as "architecture"; its component names start with it and a slash. */
  readonly name: string;
  /**
   * Parses and validates a component's value, by namespaced name such as
   * `architecture/plane`. Throws (with a message saying what is wrong) on a bad value;
   * what it returns is what is stored.
   */
  readonly components: Readonly<Record<string, (value: unknown) => Json>>;
  /** Join the editor's behaviour registry. */
  readonly behaviours?: readonly Behaviour[];
  /**
   * Behaviours that apply to every entity holding one of the module's components, as if
   * attached to it, by component name: the domain's rules, which no command can skip.
   * They also apply to an entity a `SetDomainComponent` is giving the component.
   */
  readonly rules?: Readonly<Record<string, readonly BehaviourSpec[]>>;
  /** Connectors derived from an entity's components, looked up after its type's. */
  connectors?(model: Model, id: EntityId): readonly DerivedConnector[];
  /**
   * Where an entity with a parent but no transform is, relative to its parent, as the
   * transform it lacks would say; undefined when the module does not place it. Upright
   * (position and yaw): a tilted frame is the domain's own query. Must not ask where
   * entities are (that would run the placement solver again).
   */
  place?(model: Model, id: EntityId): Transform | undefined;
  /**
   * Whether two parts are one thing seen as two, such as the two sides of a door matched
   * between rooms, so the core's no-overlap does not compare them with each other. Pure.
   */
  together?(model: Model, a: EntityId, b: EntityId): boolean;
  /**
   * What a part standing free on the floor at `point` (in the world) stands on, such as
   * the floor of the room around it, or undefined for the world's floor. Such a part is
   * that entity's child, with a transform relative to it, so it moves with it (see
   * "Standing on a room's floor" in the spec). Pure.
   */
  ground?(model: Model, point: Vec3): EntityId | undefined;
  /** True for an entity `ground` can name, such as a room's floor. Pure. */
  isGround?(model: Model, id: EntityId): boolean;
  /**
   * The commands that make the ground a part standing free at `point` stands on, where
   * `ground` names none yet, such as the world's in a model that has none (see "The
   * world as a surface" in the spec); empty when the module makes none there. Pure.
   */
  makeGround?(model: Model, point: Vec3): readonly Command[];
  /**
   * Whether the line or surface connector `ref` reaches `point` (in the world), for one
   * whose extent its bounds do not say, such as a room's floor, whose surface has no
   * bounds while the room's outline holds what stands on it; undefined where the module
   * does not say. Pure.
   */
  covers?(model: Model, ref: ConnectorRef, point: Vec3): boolean | undefined;
  /**
   * The middle of the line or surface connector `ref` (in the world), for one whose
   * extent its bounds do not say, such as a room's floor at the middle of its outline;
   * undefined where the module does not say. Click to add offers a free place there
   * (see "Click to add" in the spec). Pure.
   */
  middle?(model: Model, ref: ConnectorRef): Vec3 | undefined;
  /**
   * The entities whose connectors parts mate with when they are on `id`, where those are
   * not its own, such as the edges that join a wall: what hangs on a wall mates with its
   * edge to the floor. Click to add counts a place on one of them as on `id` (see "Click
   * to add" in the spec). Pure.
   */
  carriers?(model: Model, id: EntityId): readonly EntityId[];
  /**
   * What parts may not cross besides each other, such as the walls of rooms (see "Walls
   * keep furniture out" in the spec): no-overlap refuses a command that leaves a part
   * it moves crossing one, or an obstacle it changes crossing a part. Pure.
   */
  obstacles?(model: Model): readonly Obstacle[];
}

/**
 * Something parts may not cross that is not a part: a flat upright rectangle of no
 * thickness in the world, with holes, such as a wall with its doors and windows. Its
 * foot runs from `from` to `to`; it reaches `height` up from the lower of their heights,
 * or without end.
 */
export interface Obstacle {
  /** The entity it is, such as a wall: named in what it refuses. */
  readonly entity: EntityId;
  readonly from: Vec3;
  readonly to: Vec3;
  readonly height?: number;
  /** Where parts may pass, in metres along from `from` and up from its foot. */
  readonly holes?: readonly ObstacleHole[];
  /** Parts it lets through, such as those mated with it. */
  readonly lets?: readonly EntityId[];
}

/**
 * A hole in an obstacle: across from `from` to `to`, and up from `bottom` to `top`. Parts
 * pass through it; some may not cover it, seen square to the obstacle, such as what hangs
 * on a wall in front of a window (see "Wall furniture leaves windows clear" in the spec).
 */
export interface ObstacleHole {
  readonly from: number;
  readonly to: number;
  readonly bottom: number;
  readonly top: number;
  /** What the hole is, such as a window: named in what it refuses or advises. */
  readonly entity?: EntityId;
  /** Parts refused where they would cover it, as crossing the obstacle is. */
  readonly keepsOut?: readonly EntityId[];
  /** Parts advised not to cover it: reported, never refused. */
  readonly advises?: readonly EntityId[];
}

/** One side's view of a connection between two connectors. */
export interface Mate {
  /** This entity's connector. */
  connector: string;
  at?: readonly [column: number, row: number];
  /** The connector on the other side. */
  other: ConnectorRef;
  /** Metres along the linear connector of the mate, when one side is a line or a surface. */
  along?: number;
  /** Metres up the surface connector of the mate, when one side is a surface. */
  up?: number;
  /** The point side's yaw on a level surface connector, relative to its frame, when not zero. */
  yaw?: number;
}

export interface Entity {
  readonly id: EntityId;
  readonly components: Readonly<Components>;
}

/** Read-only, immutable model state. */
export interface Model {
  readonly entities: ReadonlyMap<EntityId, Entity>;
  readonly types: ReadonlyMap<TypeRef, CatalogType>;
  readonly templates: ReadonlyMap<TypeRef, CatalogTemplate>;
  /** Advice from the catalogs installed; absent in a model that has none. */
  readonly checks?: ReadonlyMap<TypeRef, CatalogCheck>;
  /** Which articles may be exchanged for which; absent in a model that has none. */
  readonly exchangeGroups?: ReadonlyMap<TypeRef, CatalogExchangeGroup>;
  /** The row types installed; absent in a model that has none. */
  readonly rowTypes?: ReadonlyMap<TypeRef, CatalogRowType>;
  readonly connectorKinds: ReadonlyMap<string, ConnectorKind>;
  /**
   * The domain modules of the editor that keeps this model: code, never logged or
   * compared. A model replayed without them has none, and reads their components as data.
   */
  readonly modules?: readonly DomainModule[];
  /**
   * The behaviour registry of the editor that keeps this model: code, never logged or
   * compared, as its modules are. A model replayed without an editor has none. Read by
   * `behavioursOn`, such as for the authoring layer's intent hooks (see "Ninth slice,
   * the one registry" under "Rows are entities" in the spec).
   */
  readonly behaviours?: ReadonlyMap<string, Behaviour>;
}

/**
 * A resolved effect of a command. Replay applies changes and never re-runs
 * behaviour code, so saved designs do not shift when behaviours change.
 */
export type Change =
  /** Sets components on an entity, creating it if it does not exist. */
  | { kind: "set"; entity: EntityId; set: Readonly<Components> }
  /** Removes components from an entity. */
  | {
      kind: "unset";
      entity: EntityId;
      components: readonly (keyof Components)[];
    }
  /** Removes an entity. */
  | { kind: "removed"; entity: EntityId }
  | { kind: "type-added"; type: CatalogType }
  | { kind: "template-added"; template: CatalogTemplate }
  | { kind: "check-added"; check: CatalogCheck }
  | { kind: "exchange-group-added"; group: CatalogExchangeGroup }
  | { kind: "row-type-added"; rowType: CatalogRowType }
  | { kind: "connector-kind-added"; name: string; definition: ConnectorKind };

/**
 * Takes back the last action on the model, or does again the last one taken back. Not a
 * `Command`: they are worked out from the log, never by behaviours, and sent with
 * `editor.undo()` and `editor.redo()`. In the log they are actions like any other.
 */
export type HistoryCommand = { type: "Undo" } | { type: "Redo" };

/**
 * One thing a user did, such as "Move shelf-1": the commands it became, accepted or
 * rejected as a whole, and the label people see for it in history and undo.
 */
export interface Action {
  readonly label: string;
  readonly commands: readonly Command[];
  /** Who did it, when the editor acts for someone else, as a server does. */
  readonly actor?: string;
}

export interface LogEntry {
  /** Starts at 1. */
  seq: number;
  actor: string;
  /** The action this entry belongs to, numbered from 1; its entries are consecutive. */
  action: number;
  /** The action's label, the same on all its entries. */
  label: string;
  /** The intent as sent. */
  command: Command | HistoryCommand;
  /** The resolved effect. */
  changes: readonly Change[];
  /**
   * When the server accepted the action, in UTC ISO 8601, the same on all its entries.
   * Set by the server as it stores them, never by the core, which has no clock; absent
   * on entries the server never stored, and on those it stored before it kept times.
   */
  at?: string;
  /** The application the action was sent from, such as `web` or `cli`; set like `at`. */
  application?: string;
}

export type DispatchResult =
  | { ok: true; changes: readonly Change[] }
  | { ok: false; violations: readonly Violation[] };

export interface Editor {
  /** Dispatches an `InstallCatalog` command. */
  install(catalog: Catalog): DispatchResult;
  /** One command as an action of its own, labelled with the command's type. */
  dispatch(command: Command): DispatchResult;
  /**
   * The action's commands in order, all or nothing: if any is rejected, nothing changes
   * and its violations are returned. Accepted, each command is one log entry, and all of
   * them carry the action's number and label.
   */
  dispatchAction(action: Action): DispatchResult;
  /**
   * Takes back the last action on the model, whoever did it, by restoring what it
   * changed; logged as an action of its own (`nothing-to-undo`, or `not-undoable` for an
   * action that installed types).
   */
  undo(options?: { actor?: string }): DispatchResult;
  /** Does again the last action taken back, if nothing new was done since (`nothing-to-redo`). */
  redo(options?: { actor?: string }): DispatchResult;
  /** The labels of what `undo` and `redo` would take back or do again, if anything. */
  readonly history: { readonly undo?: string; readonly redo?: string };
  /**
   * Appends entries accepted elsewhere, such as by a server, applying their stored
   * changes without running behaviours. They must continue this log: the next `seq` and
   * action numbers (`log-mismatch`).
   */
  follow(entries: readonly LogEntry[]): DispatchResult;
  /** Replaced, never mutated: a rejected command leaves it identical. */
  readonly model: Model;
  /** Accepted commands only. */
  readonly log: readonly LogEntry[];
  /**
   * A new editor that starts from this one's model and log, with the same actor, modules and
   * behaviours, and goes its own way: what is dispatched to one never reaches the other.
   * Cheap, since models are replaced, never mutated. For trying commands without
   * applying them, such as the attempts of an authoring action or a preview.
   */
  fork(): Editor;
  /**
   * What moves when `selection` is transformed as `ask` says: the selection, then what
   * the `transformed` lifecycle functions of what moves add, each once, in the order
   * found. Nothing is sent.
   */
  moving(selection: readonly EntityId[], ask: TransformAsk): EntityId[];
  /**
   * How `entity` moves when transformed as `ask` says, if a behaviour of its says (its
   * `moved` lifecycle function): the commands, or a refusal; `undefined` where none says,
   * so the landing moves it. A refusal by any of its behaviours wins. Nothing is sent.
   */
  movedBy(entity: EntityId, ask: TransformAsk): Reaction | undefined;
  /**
   * Registers `behaviours`: one this editor does not know yet is added; one it knows is
   * replaced, keeping every core hook as it is (it throws where one differs), so only
   * hooks the core does not call are added, such as the authoring layer's intent hooks
   * (see "Ninth slice, the one registry" under "Rows are entities" in the spec). Its
   * forks and its models see them.
   */
  register(behaviours: readonly Behaviour[]): void;
}

export declare function worldTransform(
  model: Model,
  id: EntityId,
): Required<Transform>;

export interface BomLine {
  type: TypeRef;
  count: number;
}

/** Something still missing from a model. A computed status, never a violation. */
export interface Gap {
  entity: EntityId;
  /** A part with no path to an anchored part, or a required connector with no mate. */
  kind: "unplaced" | "unconnected";
  /** For `unconnected`: the connector. */
  connector?: string;
}
