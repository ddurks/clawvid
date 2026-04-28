const { PI } = Math;
const V3 = (x, y, z) => new BABYLON.Vector3(x, y, z);
const AXIS = BABYLON.PhysicsConstraintAxis;
const limit = (axis, min, max) => ({ axis, minLimit: min, maxLimit: max });
const lockLinear = () => [
  limit(AXIS.LINEAR_X, 0, 0),
  limit(AXIS.LINEAR_Y, 0, 0),
  limit(AXIS.LINEAR_Z, 0, 0),
];

const GROUP_ROPE = 2;
const GROUP_PROXY = 4;
const GROUP_CLAW = 8;
const GROUP_GROUND = 16;
const GROUP_PICKUP = 32;

// ── Fishing Line (physics rope) ──

class FishingLine {
  constructor(scene) {
    this.scene = scene;
    this.line = null;
    this.segments = [];
    this.constraints = [];
    this.targetBody = null;
    this.targetMesh = null;
    this.segmentCount = 10;
    this.segmentStep = 0.6;
    this.segmentMass = 10;
    this.shapeRadius = this.segmentStep / 2;
  }

  create(anchorPos, targetMesh, targetBody) {
    this.targetMesh = targetMesh;
    this.targetBody = targetBody;
    this.dispose();

    const endPos = targetMesh
      ? targetMesh.position
      : anchorPos.add(V3(0, -this.segmentCount * this.segmentStep, 0));

    for (let i = 0; i < this.segmentCount; i++) {
      const t = i / Math.max(1, this.segmentCount - 1);
      const isAnchor = i === 0;
      const seg = isAnchor
        ? BABYLON.MeshBuilder.CreateBox(`seg${i}`, { size: 0.1 }, this.scene)
        : BABYLON.MeshBuilder.CreateCylinder(
            `seg${i}`,
            { height: this.segmentStep, diameter: 0.05 },
            this.scene,
          );
      seg.scaling = V3(0.1, 0.1, 0.1);
      seg.position.copyFrom(BABYLON.Vector3.Lerp(anchorPos, endPos, t));
      seg.isVisible = true;

      const body = new BABYLON.PhysicsBody(
        seg,
        isAnchor
          ? BABYLON.PhysicsMotionType.KINEMATIC
          : BABYLON.PhysicsMotionType.DYNAMIC,
        false,
        this.scene,
      );
      body.setMassProperties({ mass: this.segmentMass });
      body.setAngularDamping(0.999);
      body.setLinearDamping(0.999);
      body.shape = new BABYLON.PhysicsShapeSphere(
        V3(0, 0, 0),
        isAnchor ? 0.05 : this.shapeRadius,
        this.scene,
      );
      body.shape.filterMembershipMask = GROUP_ROPE;
      body.shape.filterCollideMask = 0;
      body.disablePreStep = false;
      this.segments.push(seg);
    }

    const angLimit = PI / 60;
    for (let i = 0; i < this.segments.length - 1; i++) {
      const c = new BABYLON.Physics6DoFConstraint(
        {
          pivotA: V3(0, i === 0 ? -0.05 : -this.segmentStep / 2, 0),
          pivotB: V3(0, this.segmentStep / 2, 0),
          axisA: V3(0, 0, 1),
          axisB: V3(0, 0, 1),
          perpAxisA: V3(1, 0, 0),
          perpAxisB: V3(1, 0, 0),
          collision: false,
        },
        [
          ...lockLinear(),
          limit(AXIS.ANGULAR_X, -angLimit, angLimit),
          limit(AXIS.ANGULAR_Y, -angLimit, angLimit),
          limit(AXIS.ANGULAR_Z, -angLimit, angLimit),
        ],
        this.scene,
      );
      this.segments[i].physicsBody.addConstraint(
        this.segments[i + 1].physicsBody,
        c,
      );
      const friction = i === 0 ? 0 : 500;
      c.setAxisFriction(AXIS.ANGULAR_X, friction);
      c.setAxisFriction(AXIS.ANGULAR_Y, friction);
      c.setAxisFriction(AXIS.ANGULAR_Z, friction);
      this.constraints.push(c);
    }

    if (this.targetBody) {
      const tail = new BABYLON.BallAndSocketConstraint(
        V3(0, -this.segmentStep / 2, 0),
        V3(0, 0, 0),
        V3(0, 1, 0),
        V3(0, 1, 0),
        this.scene,
      );
      this.segments.at(-1).physicsBody.addConstraint(this.targetBody, tail);
      this.constraints.push(tail);
    }

    this.updateVisual();
  }

  setAnchorPosition(pos) {
    if (this.segments.length) this.segments[0].position.copyFrom(pos);
  }

  updateVisual() {
    if (!this.segments.length) return;
    const path = this.segments.map((s) => s.position.clone());
    if (this.targetMesh) path.push(this.targetMesh.position.clone());
    if (this.line) this.line.dispose();
    this.line = BABYLON.MeshBuilder.CreateTube(
      "fishingLine",
      { path, radius: 0.1 },
      this.scene,
    );
    this.line.material =
      this.scene.getMaterialByName("metal") ||
      new BABYLON.StandardMaterial("lineMat", this.scene);
  }

  dispose() {
    this.constraints.forEach((c) => c.dispose());
    this.constraints = [];
    this.segments.forEach((s) => {
      s.physicsBody?.dispose();
      s.dispose();
    });
    this.segments = [];
    if (this.line) {
      this.line.dispose();
      this.line = null;
    }
  }
}

// ── Claw Machine Game ──

class ClawMachineGame {
  constructor() {
    this.canvas = document.getElementById("canvas");
    this.engine = null;
    this.scene = null;
    this.camera = null;
    this.character = null;
    this.weightProxy = null;
    this.fishingLine = null;
    this.claws = [];
    this.clawAnchors = [];
    this.clawJoints = [];
    this.physicsAggregates = [];
    this.physicsViewer = null;
    this.physicsDebugEnabled = false;
    this.anchorPosition = V3(0, 4, 0);
    this.anchorMoveSpeed = 3;
    this.input = {};
    this.clawOpen = false;
    this.clawOpenAngle = PI / 4;
    this.gripStrength = 500;
    this.currentAnim = null;
    this.lastPickupContactTime = -Infinity;
    this.init();
  }

  // ── Initialization ──

  async init() {
    this.engine = new BABYLON.Engine(this.canvas, true);
    this.scene = new BABYLON.Scene(this.engine);
    this.scene.clearColor = new BABYLON.Color3(0.2, 0.3, 0.5);
    await this.scene.enablePhysics(
      V3(0, -9.81, 0),
      new BABYLON.HavokPlugin(true, await HavokPhysics()),
    );

    this.setupLighting();
    await this.loadCharacter();
    this.setupCollisionTracking();
    this.setupCamera();
    this.setupInput();

    this.engine.runRenderLoop(() => {
      const dt = this.engine.getDeltaTime() * 0.001;
      this.updateAnchor(dt);
      this.updateClawAnchors();
      this.updateAnimations();
      this.fishingLine?.updateVisual();
      this.scene.render();
    });
    window.addEventListener("resize", () => this.engine.resize());
  }

  // ── Character & Claw Loading ──

  async loadCharacter() {
    const result = await BABYLON.SceneLoader.ImportMeshAsync(
      "",
      "",
      "clawmachine.glb",
      this.scene,
    );
    this.character = result.meshes[0];

    this.animIdle =
      this.scene.getAnimationGroupByName("idle") ||
      this.scene.animationGroups[0];
    this.animLookdown = this.scene.getAnimationGroupByName("lookdown_idle");
    this.animHolding = this.scene.getAnimationGroupByName("idle.001");
    this.animNoo = this.scene.getAnimationGroupByName("noo");
    this.nooPlaying = false;
    this.wasHolding = false;
    if (this.animNoo) {
      this.animNoo.speedRatio = 2.0;
      this.animNoo.onAnimationGroupEndObservable.add(() => {
        this.nooPlaying = false;
      });
    }
    this.playAnim(this.animIdle);

    const clawMeshes = this.bakeMeshes(result.meshes, [
      "claw",
      "claw.001",
      "claw.002",
    ]);
    clawMeshes.forEach((mesh, i) => this.setupClawFinger(mesh, i));

    this.setupRope();
    this.setupGround();
    await this.setupPickup();
  }

  bakeMeshes(meshes, names) {
    const baked = [];
    for (const name of names) {
      const mesh = meshes.find((m) => m.name === name);
      if (!mesh) continue;
      mesh.computeWorldMatrix(true);
      const ws = V3(0, 0, 0),
        wr = new BABYLON.Quaternion(),
        wp = V3(0, 0, 0);
      mesh.getWorldMatrix().decompose(ws, wr, wp);
      mesh.parent = null;
      mesh.position = V3(0, 0, 0);
      mesh.rotationQuaternion = wr;
      mesh.scaling = ws;
      mesh.bakeCurrentTransformIntoVertices();
      mesh.position = wp.clone();
      mesh.rotationQuaternion = BABYLON.Quaternion.Identity();
      mesh.scaling = V3(1, 1, 1);
      baked.push(mesh);
    }
    return baked;
  }

  setupClawFinger(mesh, index) {
    const a = ([0, 2, 1][index] / 3) * PI * 2;
    const rotAxis = V3(Math.cos(a), 0, Math.sin(a));
    let perp = BABYLON.Vector3.Cross(rotAxis, V3(0, 1, 0));
    if (perp.length() < 0.001)
      perp = BABYLON.Vector3.Cross(rotAxis, V3(1, 0, 0));
    perp.normalize();

    // Kinematic anchor
    const anchor = new BABYLON.Mesh("anchor_" + mesh.name, this.scene);
    anchor.position = mesh.position.clone();
    anchor.rotationQuaternion = BABYLON.Quaternion.Identity();
    anchor.isVisible = false;
    anchor.computeWorldMatrix(true);
    const anchorAgg = new BABYLON.PhysicsAggregate(
      anchor,
      BABYLON.PhysicsShapeType.SPHERE,
      { mass: 0, radius: 0.001 },
      this.scene,
    );
    anchorAgg.body.setMotionType(BABYLON.PhysicsMotionType.KINEMATIC);
    anchorAgg.body.disablePreStep = false;
    this.clawAnchors.push({ mesh: anchor, offset: mesh.position.clone() });

    // Compound physics shape from vertex slices
    mesh.computeWorldMatrix(true);
    const container = this.buildSlicedHull(mesh, 6);
    container.filterMembershipMask = GROUP_CLAW;
    container.filterCollideMask = GROUP_GROUND | GROUP_PICKUP;

    const clawBody = new BABYLON.PhysicsBody(
      mesh,
      BABYLON.PhysicsMotionType.DYNAMIC,
      false,
      this.scene,
    );
    clawBody.shape = container;
    clawBody.setMassProperties({ mass: 2 });
    mesh.physicsBody = clawBody;

    // Hinge constraint
    const constraint = new BABYLON.Physics6DoFConstraint(
      {
        pivotA: V3(0, 0, 0),
        pivotB: V3(0, 0, 0),
        axisA: rotAxis,
        axisB: rotAxis,
        perpAxisA: perp,
        perpAxisB: perp,
      },
      [
        ...lockLinear(),
        limit(AXIS.ANGULAR_Y, 0, 0),
        limit(AXIS.ANGULAR_Z, 0, 0),
        limit(AXIS.ANGULAR_X, 0, this.clawOpenAngle),
      ],
      this.scene,
    );

    const clawRef = {
      body: clawBody,
      shape: container,
      dispose() {
        clawBody.dispose();
        container.dispose();
      },
    };
    this.physicsAggregates.push(anchorAgg, clawRef);
    anchorAgg.body.addConstraint(clawBody, constraint);

    constraint.setAxisMotorType(
      AXIS.ANGULAR_X,
      BABYLON.PhysicsConstraintMotorType.VELOCITY,
    );
    constraint.setAxisMotorTarget(AXIS.ANGULAR_X, -2.0);
    constraint.setAxisMotorMaxForce(AXIS.ANGULAR_X, this.gripStrength);
    this.clawJoints.push(constraint);
    this.claws.push(mesh);
  }

  buildSlicedHull(mesh, sliceCount) {
    const positions = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
    const verts = [];
    for (let j = 0; j < positions.length; j += 3)
      verts.push(V3(positions[j], positions[j + 1], positions[j + 2]));

    let minY = Infinity,
      maxY = -Infinity;
    for (const v of verts) {
      minY = Math.min(minY, v.y);
      maxY = Math.max(maxY, v.y);
    }

    const sliceH = (maxY - minY) / sliceCount;
    const container = new BABYLON.PhysicsShapeContainer(this.scene);

    for (let s = 0; s < sliceCount; s++) {
      const lo = minY + s * sliceH - sliceH * 0.15;
      const hi = minY + (s + 1) * sliceH + sliceH * 0.15;
      const sliceVerts = verts.filter((v) => v.y >= lo && v.y <= hi);
      if (sliceVerts.length < 4) continue;

      const sliceMesh = new BABYLON.Mesh(`slice_${mesh.name}_${s}`, this.scene);
      const flat = new Float32Array(sliceVerts.length * 3);
      sliceVerts.forEach((v, idx) => {
        flat[idx * 3] = v.x;
        flat[idx * 3 + 1] = v.y;
        flat[idx * 3 + 2] = v.z;
      });
      const vertData = new BABYLON.VertexData();
      vertData.positions = flat;
      vertData.indices = Array.from(
        { length: sliceVerts.length },
        (_, idx) => idx,
      );
      vertData.applyToMesh(sliceMesh);
      sliceMesh.isVisible = false;

      container.addChild(
        new BABYLON.PhysicsShapeConvexHull(sliceMesh, this.scene),
        V3(0, 0, 0),
        BABYLON.Quaternion.Identity(),
      );
    }
    return container;
  }

  // ── Rope ──

  setupRope() {
    this.fishingLine = new FishingLine(this.scene);
    const weightPos = this.anchorPosition.add(V3(0, -10 * 0.6, 0));
    this.weightProxy = BABYLON.MeshBuilder.CreateSphere(
      "weightProxy",
      { diameter: 0.1 },
      this.scene,
    );
    this.weightProxy.position.copyFrom(weightPos);
    this.weightProxy.isVisible = false;
    this.weightProxy.computeWorldMatrix(true);
    const agg = new BABYLON.PhysicsAggregate(
      this.weightProxy,
      BABYLON.PhysicsShapeType.SPHERE,
      { mass: 500, radius: 0.001 },
      this.scene,
    );
    agg.body.setAngularDamping(0.999);
    agg.body.setLinearDamping(0.999);
    agg.shape.filterMembershipMask = GROUP_PROXY;
    agg.shape.filterCollideMask = 0;
    this.physicsAggregates.push(agg);
    this.fishingLine.create(this.anchorPosition, this.weightProxy, agg.body);
  }

  // ── Ground & Pickup Objects ──

  setupGround() {
    const ground = BABYLON.MeshBuilder.CreateGround(
      "ground",
      { width: 50, height: 50 },
      this.scene,
    );
    ground.position.y = -15;
    ground.material = Object.assign(
      new BABYLON.StandardMaterial("groundMat", this.scene),
      {
        diffuseColor: new BABYLON.Color3(0.3, 0.3, 0.3),
      },
    );
    const agg = new BABYLON.PhysicsAggregate(
      ground,
      BABYLON.PhysicsShapeType.BOX,
      { mass: 0, friction: 0.8, restitution: 0.1 },
      this.scene,
    );
    agg.shape.filterMembershipMask = GROUP_GROUND;
    agg.shape.filterCollideMask = GROUP_CLAW | GROUP_PICKUP;
    this.physicsAggregates.push(agg);
  }

  async setupPickup() {
    const Y = -14.5,
      RADIUS = 6;
    const randPos = () => {
      const a = Math.random() * 2 * PI,
        r = Math.sqrt(Math.random()) * RADIUS;
      return V3(Math.cos(a) * r, Y, Math.sin(a) * r);
    };

    const result = await BABYLON.SceneLoader.ImportMeshAsync(
      "",
      "",
      "pickup_objects.glb",
      this.scene,
    );

    // Find the __root__ node
    const root = result.meshes.find((m) => m.name === "__root__") || result.meshes[0];

    // Group meshes by their top-level parent under root (each object in the GLB)
    const topLevelNodes = root.getChildren();
    for (const node of topLevelNodes) {
      // Collect all descendant meshes with geometry (including the node itself)
      const parts = [];
      const gather = (n) => {
        if (n.getTotalVertices && n.getTotalVertices() > 0) parts.push(n);
        if (n.getChildren) n.getChildren().forEach(gather);
      };
      gather(node);
      if (parts.length === 0) continue;

      // Bake world transforms into each part's vertices
      for (const part of parts) {
        part.computeWorldMatrix(true);
        const ws = V3(0, 0, 0),
          wr = new BABYLON.Quaternion(),
          wp = V3(0, 0, 0);
        part.getWorldMatrix().decompose(ws, wr, wp);
        part.parent = null;
        part.position = V3(0, 0, 0);
        part.rotationQuaternion = wr;
        part.scaling = ws;
        part.bakeCurrentTransformIntoVertices();
        part.position = wp.clone();
        part.rotationQuaternion = BABYLON.Quaternion.Identity();
        part.scaling = V3(1, 1, 1);
      }

      // Merge all parts into a single mesh, preserving multi-material
      let merged;
      if (parts.length === 1) {
        merged = parts[0];
      } else {
        merged = BABYLON.Mesh.MergeMeshes(parts, true, true, undefined, false, true);
        if (!merged) continue;
      }
      merged.name = "pickup_" + node.name;
      merged.position = randPos();
      merged.rotationQuaternion = BABYLON.Quaternion.Identity();
      merged.scaling = V3(1, 1, 1);

      merged.computeWorldMatrix(true);
      const agg = new BABYLON.PhysicsAggregate(
        merged,
        BABYLON.PhysicsShapeType.CONVEX_HULL,
        { mass: 2.5, friction: 1, restitution: 0.2 },
        this.scene,
      );
      agg.shape.filterMembershipMask = GROUP_PICKUP;
      agg.shape.filterCollideMask = GROUP_CLAW | GROUP_GROUND | GROUP_PICKUP;
      this.physicsAggregates.push(agg);
    }

    // Clean up the now-empty root node
    root.dispose();
  }

  // ── Camera & Lighting ──

  setupCamera() {
    this.camera = new BABYLON.ArcRotateCamera(
      "camera",
      PI / 2,
      PI / 2,
      30,
      V3(0, -10, 0),
      this.scene,
    );
    this.camera.attachControl(this.canvas, true);
    this.camera.lowerRadiusLimit = 1;
    this.camera.upperRadiusLimit = 30;
    this.camera.lowerBetaLimit = 0.1;
    this.camera.upperBetaLimit = PI / 2;
    this.camera.wheelDeltaPercentage = 0.01;
    this.camera.inertia = 0.6;
  }

  setupLighting() {
    new BABYLON.HemisphericLight("ambient", V3(1, 1, 1), this.scene).intensity =
      0.6;
    Object.assign(new BABYLON.PointLight("main", V3(3, 5, 3), this.scene), {
      intensity: 1,
      range: 50,
    });
    Object.assign(new BABYLON.PointLight("fill", V3(-3, 3, -3), this.scene), {
      intensity: 0.5,
      range: 50,
    });
  }

  // ── Input ──

  setupInput() {
    const moveKeys = new Set(["w", "a", "s", "d", "q", "e"]);
    window.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        this.toggleClaw();
      }
      if (k === "p") this.togglePhysicsDebug();
      if (moveKeys.has(k)) this.input[k] = true;
    });
    window.addEventListener("keyup", (e) => {
      const k = e.key.toLowerCase();
      if (moveKeys.has(k)) this.input[k] = false;
    });
  }

  // ── Per-Frame Updates ──

  updateAnchor(dt) {
    let fx = 0,
      fz = 0;
    if (this.input.w) fz += 1;
    if (this.input.s) fz -= 1;
    if (this.input.a) fx -= 1;
    if (this.input.d) fx += 1;

    if (fx || fz) {
      const alpha = this.camera?.alpha || 0;
      const sinA = Math.sin(alpha),
        cosA = Math.cos(alpha);
      const wx = -fx * sinA - fz * cosA;
      const wz = fx * cosA - fz * sinA;
      const len = Math.sqrt(wx * wx + wz * wz);
      const speed = (this.anchorMoveSpeed * dt) / len;
      this.anchorPosition.x += wx * speed;
      this.anchorPosition.z += wz * speed;
    }

    if (this.input.q) this.anchorPosition.y += 2 * dt;
    if (this.input.e) this.anchorPosition.y -= 2 * dt;

    if (fx || fz || this.input.q || this.input.e)
      this.fishingLine?.setAnchorPosition(this.anchorPosition);
  }

  updateClawAnchors() {
    if (!this.weightProxy || !this.clawAnchors.length) return;
    const p = this.weightProxy.position;
    const yOff = -2.5;
    if (this.character) this.character.position.set(p.x, p.y + yOff, p.z);
    for (const { mesh, offset } of this.clawAnchors)
      mesh.position.set(p.x + offset.x, p.y + yOff + offset.y, p.z + offset.z);
  }

  // ── Animations ──

  playAnim(anim) {
    if (!anim || this.currentAnim === anim) return;
    this.currentAnim?.stop();
    anim.play(true);
    this.currentAnim = anim;
  }

  updateAnimations() {
    const holding = this.isClawTouchingPickup();

    if (this.wasHolding && !holding && this.animNoo) {
      this.currentAnim?.stop();
      this.animNoo.play(false);
      this.currentAnim = this.animNoo;
      this.nooPlaying = true;
    }
    this.wasHolding = holding;

    if (this.nooPlaying) return;

    if (holding) this.playAnim(this.animHolding);
    else if (this.clawOpen) this.playAnim(this.animLookdown);
    else this.playAnim(this.animIdle);
  }

  // ── Collision Tracking ──

  setupCollisionTracking() {
    for (const claw of this.claws) {
      const body = claw.physicsBody;
      if (!body) continue;
      body.setCollisionCallbackEnabled(true);
      body.getCollisionObservable().add((ev) => {
        const other = ev.collider === body ? ev.collidedAgainst : ev.collider;
        const mask = other.shape?.filterMembershipMask || 0;
        if (mask & GROUP_PICKUP && !(mask & GROUP_CLAW))
          this.lastPickupContactTime = performance.now();
      });
    }
  }

  isClawTouchingPickup() {
    return performance.now() - this.lastPickupContactTime < 1000;
  }

  // ── Toggles ──

  toggleClaw() {
    this.clawOpen = !this.clawOpen;
    const vel = this.clawOpen ? 2.0 : -2.0;
    this.clawJoints.forEach((c) => c.setAxisMotorTarget(AXIS.ANGULAR_X, vel));
  }

  togglePhysicsDebug() {
    this.physicsDebugEnabled = !this.physicsDebugEnabled;
    if (this.physicsDebugEnabled) {
      this.physicsViewer = new BABYLON.PhysicsViewer(this.scene);
      this.physicsAggregates.forEach((a) =>
        this.physicsViewer.showBody(a.body),
      );
    } else {
      this.physicsViewer?.dispose();
      this.physicsViewer = null;
    }
  }
}

window.addEventListener("DOMContentLoaded", () => {
  window.gameController = new ClawMachineGame();
});
