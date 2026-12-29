// SPDX-License-Identifier: AGPL-3.0-only
// Electrical and Fluid Rules Check (ERC) engine for FluidForge circuits.

import type {
  CircuitPage,
  ComponentInstance,
  ErcDiagnostic,
  FluidForgeProject,
  PortTerminator,
  PortType,
  WireConnection,
} from './types.ts';
import { COMPONENT_TYPE_IDS } from './typeIds.ts';
import { getComponentSpec } from './catalog.ts';
import { getComponentPorts } from './project.ts';

const LINK_TARGET_KEYS = ['targetValveId', 'masterId', 'targetComponentId', 'cylinderId', 'subGrafcet'] as const;

const AIR_SUPPLY_TYPE_IDS = new Set<string>([
  COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY,
  COMPONENT_TYPE_IDS.PNEU_FRL_UNIT,
  COMPONENT_TYPE_IDS.PNEU_FRL_SIMPLIFIED,
  COMPONENT_TYPE_IDS.PNEU_STARTUP_VALVE,
]);

const HYD_PUMP_TYPE_IDS = new Set<string>([
  COMPONENT_TYPE_IDS.HYD_PUMP_FIXED,
  COMPONENT_TYPE_IDS.HYD_PUMP_VARIABLE,
]);

const AUX_CONTACT_TYPE_IDS = new Set<string>([
  COMPONENT_TYPE_IDS.ELEC_CONTACT_NO,
  COMPONENT_TYPE_IDS.ELEC_CONTACT_NC,
  COMPONENT_TYPE_IDS.ELEC_CONTACT_CO,
]);

const SOLENOID_TYPE_IDS = new Set<string>([
  COMPONENT_TYPE_IDS.ELEC_SOLENOID,
  COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP,
]);

const PROX_MAG_TYPE_IDS = new Set<string>([COMPONENT_TYPE_IDS.ELEC_PROX_MAG]);

function isFluidPortType(type: PortType): boolean {
  return type === 'pneumatic' || type === 'hydraulic';
}

function isPortCompatibleWithWire(portType: PortType, wireDomain: PortType, compTypeId?: string): boolean {
  if (portType === wireDomain) return true;
  if (
    (compTypeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q || compTypeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q) &&
    portType === 'digital' &&
    wireDomain === 'electric'
  ) {
    return true;
  }
  if (wireDomain === 'signal') {
    return portType === 'electric' || portType === 'digital';
  }
  if (wireDomain === 'electric') {
    return portType === 'signal';
  }
  if (wireDomain === 'digital') {
    return portType === 'signal';
  }
  return false;
}

function makeDiagnostic(
  index: number,
  code: string,
  severity: 'error' | 'warning' | 'info',
  pageId: string,
  message: string,
  refs?: { componentId?: string; portId?: string; wireId?: string }
): ErcDiagnostic {
  const diag: ErcDiagnostic = {
    id: `erc-${index}-${code}`,
    severity,
    code,
    message,
    pageId,
  };
  if (refs?.componentId) diag.componentId = refs.componentId;
  if (refs?.portId) diag.portId = refs.portId;
  if (refs?.wireId) diag.wireId = refs.wireId;
  return diag;
}

function createUnionFind(): {
  find: (x: string) => string;
  union: (a: string, b: string) => void;
} {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = parent.get(x) ?? x;
    while (root !== (parent.get(root) ?? root)) {
      root = parent.get(root) ?? root;
    }
    let cur = x;
    while (cur !== root) {
      const next = parent.get(cur) ?? root;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent.set(rb, ra);
    }
  };
  return { find, union };
}

function isZeroImpedanceElement(comp: ComponentInstance): { portA: string; portB: string } | null {
  switch (comp.typeId) {
    case COMPONENT_TYPE_IDS.ELEC_JUNCTION:
      return { portA: '1', portB: '2' };
    case COMPONENT_TYPE_IDS.ELEC_AMMETER:
      return { portA: '+', portB: '-' };
    case COMPONENT_TYPE_IDS.ELEC_FUSE:
      return comp.params.blown === true ? null : { portA: '1', portB: '2' };
    case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB:
      return comp.params.pressed === true || comp.params.closed === true ? { portA: '1', portB: '2' } : null;
    case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB:
      return comp.params.pressed !== true && comp.params.closed !== false ? { portA: '1', portB: '2' } : null;
    case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_DETENT:
      return comp.params.latchedOn === true || comp.params.closed === true ? { portA: '1', portB: '2' } : null;
    case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_DETENT:
      return comp.params.latchedOn !== true && comp.params.closed !== false ? { portA: '1', portB: '2' } : null;
    case COMPONENT_TYPE_IDS.ELEC_SWITCH_CO_PB:
      return comp.params.pressed === true ? { portA: '11', portB: '14' } : { portA: '11', portB: '12' };
    case COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM:
      return comp.params.latched !== true ? { portA: '11', portB: '12' } : null;
    case COMPONENT_TYPE_IDS.ELEC_RESISTOR: {
      const r = Number(comp.params.resistanceOhm ?? 1000);
      return r <= 0.05 ? { portA: '1', portB: '2' } : null;
    }
    default:
      return null;
  }
}

function checkShortCircuits(
  page: CircuitPage,
  emit: (code: string, severity: 'error' | 'warning' | 'info', message: string, refs?: { componentId?: string; wireId?: string }) => void
): void {
  const compMap = new Map<string, ComponentInstance>();
  for (const c of page.components) compMap.set(c.id, c);

  // Collect 24V and 0V electrical rails via Union-Find over zero-impedance electric paths.
  const uf = createUnionFind();
  const nodeKey = (compId: string, portId: string): string => `${compId}::${portId}`;

  for (const w of page.wires) {
    if (w.domain !== 'electric') continue;
    uf.union(nodeKey(w.from.componentId, w.from.portId), nodeKey(w.to.componentId, w.to.portId));
  }

  for (const c of page.components) {
    const bridge = isZeroImpedanceElement(c);
    if (bridge) {
      uf.union(nodeKey(c.id, bridge.portA), nodeKey(c.id, bridge.portB));
    }
    if (c.typeId === COMPONENT_TYPE_IDS.ELEC_JUNCTION) {
      uf.union(nodeKey(c.id, '1'), nodeKey(c.id, '3'));
      uf.union(nodeKey(c.id, '1'), nodeKey(c.id, '4'));
    }
  }

  const pos24Roots: Array<{ compId: string; root: string }> = [];
  const zeroVRoots: Array<{ compId: string; root: string }> = [];

  for (const c of page.components) {
    if (c.typeId === COMPONENT_TYPE_IDS.ELEC_POT_24V) {
      pos24Roots.push({ compId: c.id, root: uf.find(nodeKey(c.id, 'L+')) });
    } else if (c.typeId === COMPONENT_TYPE_IDS.ELEC_POT_0V) {
      zeroVRoots.push({ compId: c.id, root: uf.find(nodeKey(c.id, 'L-')) });
    } else if (c.typeId === COMPONENT_TYPE_IDS.ELEC_DC_SOURCE) {
      pos24Roots.push({ compId: c.id, root: uf.find(nodeKey(c.id, '+')) });
      zeroVRoots.push({ compId: c.id, root: uf.find(nodeKey(c.id, '-')) });
    } else if (c.typeId === COMPONENT_TYPE_IDS.ELEC_AC_SOURCE) {
      pos24Roots.push({ compId: c.id, root: uf.find(nodeKey(c.id, 'L')) });
      zeroVRoots.push({ compId: c.id, root: uf.find(nodeKey(c.id, 'N')) });
    }
  }

  const reportedPairs = new Set<string>();
  for (const p of pos24Roots) {
    for (const z of zeroVRoots) {
      if (p.root === z.root) {
        const pairKey = `${p.compId}::${z.compId}`;
        if (reportedPairs.has(pairKey)) continue;
        reportedPairs.add(pairKey);
        const pComp = compMap.get(p.compId);
        const zComp = compMap.get(z.compId);
        emit(
          'ERC_SHORT_CIRCUIT',
          'error',
          `Zero-impedance short circuit detected between 24V source "${pComp?.designation ?? p.compId}" and 0V return "${zComp?.designation ?? z.compId}".`,
          { componentId: p.compId }
        );
      }
    }
  }
}

export function runErcCheck(project: FluidForgeProject): ErcDiagnostic[] {
  const diagnostics: ErcDiagnostic[] = [];
  let idx = 0;
  const push = (
    code: string,
    severity: 'error' | 'warning' | 'info',
    pageId: string,
    message: string,
    refs?: { componentId?: string; portId?: string; wireId?: string }
  ): void => {
    diagnostics.push(makeDiagnostic(idx++, code, severity, pageId, message, refs));
  };

  // Build global component index across all pages for cross-page link & designation validation.
  const allComponentsById = new Map<string, { comp: ComponentInstance; pageId: string }>();
  const allDesignations = new Map<string, string>();
  const designationCounts = new Map<string, Array<{ comp: ComponentInstance; pageId: string }>>();

  for (const page of project.pages) {
    for (const comp of page.components) {
      allComponentsById.set(comp.id, { comp, pageId: page.id });
      if (comp.designation) {
        allDesignations.set(comp.designation, comp.id);
        const list = designationCounts.get(comp.designation) ?? [];
        list.push({ comp, pageId: page.id });
        designationCounts.set(comp.designation, list);
      }
    }
  }

  // 1. Duplicate designations across the project.
  for (const [designation, entries] of designationCounts.entries()) {
    if (entries.length > 1) {
      for (let i = 1; i < entries.length; i++) {
        const entry = entries[i]!;
        push(
          'ERC_DUPLICATE_DESIGNATION',
          'warning',
          entry.pageId,
          `Duplicate component designation "${designation}" (${entries.length} occurrences across project).`,
          { componentId: entry.comp.id }
        );
      }
    }
  }

  // 2. Per-page checks.
  for (const page of project.pages) {
    const compMap = new Map<string, ComponentInstance>();
    for (const c of page.components) {
      compMap.set(c.id, c);
    }

    // 2a. Unconnected fluid working ports without explicit terminator.
    const connectedPortKeys = new Set<string>();
    for (const w of page.wires) {
      connectedPortKeys.add(`${w.from.componentId}::${w.from.portId}`);
      connectedPortKeys.add(`${w.to.componentId}::${w.to.portId}`);
    }

    for (const comp of page.components) {
      const ports = getComponentPorts(comp);
      for (const p of ports) {
        if (!isFluidPortType(p.type)) continue;
        const key = `${comp.id}::${p.id}`;
        if (connectedPortKeys.has(key)) continue;
        const effectiveTerminator: PortTerminator =
          comp.portTerminators?.[p.id] ?? p.defaultTerminator ?? 'none';
        if (effectiveTerminator === 'none') {
          push(
            'ERC_UNCONNECTED_FLUID_PORT',
            'warning',
            page.id,
            `Fluid working port ${p.designation} on "${comp.designation}" is unconnected and has no terminator.`,
            { componentId: comp.id, portId: p.id }
          );
        }
      }
    }

    // 2b. Wire endpoint existence, domain mismatch, and duplicate wires.
    const seenWirePairs = new Map<string, string>();
    for (const w of page.wires) {
      const fromComp = compMap.get(w.from.componentId);
      const toComp = compMap.get(w.to.componentId);
      const fromPort = fromComp ? getComponentPorts(fromComp).find((p) => p.id === w.from.portId) : undefined;
      const toPort = toComp ? getComponentPorts(toComp).find((p) => p.id === w.to.portId) : undefined;

      if (!fromComp || !fromPort || !toComp || !toPort) {
        push(
          'ERC_BROKEN_WIRE_ENDPOINT',
          'error',
          page.id,
          `Wire "${w.id}" references a missing component or port endpoint.`,
          { wireId: w.id }
        );
        continue;
      }

      if (!isPortCompatibleWithWire(fromPort.type, w.domain, fromComp.typeId)) {
        push(
          'ERC_DOMAIN_MISMATCH',
          'error',
          page.id,
          `Domain mismatch on wire "${w.label ?? w.id}": source port ${fromPort.id} is "${fromPort.type}" but wire is "${w.domain}".`,
          { wireId: w.id, componentId: fromComp.id, portId: fromPort.id }
        );
      }
      if (!isPortCompatibleWithWire(toPort.type, w.domain, toComp.typeId)) {
        push(
          'ERC_DOMAIN_MISMATCH',
          'error',
          page.id,
          `Domain mismatch on wire "${w.label ?? w.id}": target port ${toPort.id} is "${toPort.type}" but wire is "${w.domain}".`,
          { wireId: w.id, componentId: toComp.id, portId: toPort.id }
        );
      }

      const a = `${w.from.componentId}::${w.from.portId}`;
      const b = `${w.to.componentId}::${w.to.portId}`;
      const unordered = a <= b ? `${w.domain}|${a}|${b}` : `${w.domain}|${b}|${a}`;
      const existingWireId = seenWirePairs.get(unordered);
      if (existingWireId) {
        push(
          'ERC_DUPLICATE_WIRE',
          'warning',
          page.id,
          `Duplicate wire between ${a.replace('::', '.')} and ${b.replace('::', '.')} (already connected by "${existingWireId}").`,
          { wireId: w.id }
        );
      } else {
        seenWirePairs.set(unordered, w.id);
      }
    }

    // 2c. Unresolved solenoid/relay/proximity/subgrafcet links.
    for (const comp of page.components) {
      const links = comp.links ?? {};
      for (const key of LINK_TARGET_KEYS) {
        const targetId = links[key];
        if (targetId && !allComponentsById.has(targetId)) {
          push(
            'ERC_UNRESOLVED_LINK',
            'error',
            page.id,
            `Component "${comp.designation}" has unresolved link "${key}" -> "${targetId}".`,
            { componentId: comp.id }
          );
        }
      }

      if (links.targetLabel && !links.targetValveId && !allDesignations.has(links.targetLabel)) {
        push(
          'ERC_UNRESOLVED_LINK',
          'error',
          page.id,
          `Component "${comp.designation}" references unknown target designation "${links.targetLabel}".`,
          { componentId: comp.id }
        );
      }

      if (AUX_CONTACT_TYPE_IDS.has(comp.typeId)) {
        const hasMaster = Boolean(links.masterId || links.targetComponentId || links.targetLabel);
        if (!hasMaster) {
          push(
            'ERC_UNRESOLVED_LINK',
            'warning',
            page.id,
            `Auxiliary contact "${comp.designation}" is not linked to any master relay or coil.`,
            { componentId: comp.id }
          );
        }
      }

      if (PROX_MAG_TYPE_IDS.has(comp.typeId)) {
        const hasTarget = Boolean(links.cylinderId || links.targetComponentId || links.targetLabel);
        if (!hasTarget) {
          push(
            'ERC_UNRESOLVED_LINK',
            'warning',
            page.id,
            `Magnetic proximity switch "${comp.designation}" is not linked to a cylinder target.`,
            { componentId: comp.id }
          );
        }
      }

      if (SOLENOID_TYPE_IDS.has(comp.typeId)) {
        const hasSolenoidLink =
          links.targetValveId !== undefined ||
          links.targetComponentId !== undefined ||
          links.targetLabel !== undefined;
        if (hasSolenoidLink) {
          // If targetLabel is present without explicit targetValveId, validate designation exists.
          if (!links.targetValveId && !links.targetComponentId && links.targetLabel && !allDesignations.has(links.targetLabel)) {
            push(
              'ERC_UNRESOLVED_LINK',
              'error',
              page.id,
              `Solenoid "${comp.designation}" cannot resolve target valve "${links.targetLabel}".`,
              { componentId: comp.id }
            );
          }
        }
      }
    }

    // 2d. 24V-to-0V zero-impedance short circuits.
    checkShortCircuits(page, (code, severity, message, refs) => {
      push(code, severity, page.id, message, refs);
    });

    // 2e. Hydraulic pump without relief valve.
    const hydPumps = page.components.filter((c) => HYD_PUMP_TYPE_IDS.has(c.typeId));
    const hydReliefs = page.components.filter((c) => c.typeId === COMPONENT_TYPE_IDS.HYD_PRESSURE_RELIEF);
    if (hydPumps.length > 0 && hydReliefs.length === 0) {
      for (const pump of hydPumps) {
        push(
          'ERC_HYD_PUMP_NO_RELIEF',
          'error',
          page.id,
          `Hydraulic pump "${pump.designation}" has no pressure relief valve protecting the circuit.`,
          { componentId: pump.id }
        );
      }
    }

    // 2f. Pneumatic circuit without air supply.
    const pneuComponents = page.components.filter((c) => {
      const spec = getComponentSpec(c.typeId);
      if (spec?.domain === 'pneumatic') return true;
      return getComponentPorts(c).some((p) => p.type === 'pneumatic');
    });
    const hasAirSupply = page.components.some((c) => AIR_SUPPLY_TYPE_IDS.has(c.typeId));
    if (pneuComponents.length > 0 && !hasAirSupply) {
      push(
        'ERC_PNEU_NO_AIR_SUPPLY',
        'error',
        page.id,
        'Pneumatic circuit contains no compressed air supply unit (e.g. Compressed Air Supply / FRL).',
        { componentId: pneuComponents[0]?.id }
      );
    }

    // 2g. GRAFCET missing initial step / empty transition condition.
    const grafcetComponents = page.components.filter((c) => {
      const spec = getComponentSpec(c.typeId);
      return spec?.domain === 'grafcet';
    });
    const steps = grafcetComponents.filter((c) => c.typeId === COMPONENT_TYPE_IDS.GRAFCET_STEP);
    if (grafcetComponents.length > 0 && steps.length > 0) {
      const hasInitial = steps.some((s) => s.params.isInitial === true || s.params.initial === true);
      if (!hasInitial) {
        push(
          'ERC_GRAFCET_NO_INITIAL_STEP',
          'error',
          page.id,
          'GRAFCET sequence has no initial step marked (params.isInitial = true).',
          { componentId: steps[0]!.id }
        );
      }
    } else if (grafcetComponents.length > 0 && steps.length === 0) {
      push(
        'ERC_GRAFCET_NO_INITIAL_STEP',
        'error',
        page.id,
        'GRAFCET diagram contains no step components.'
      );
    }

    const transitions = page.components.filter((c) => c.typeId === COMPONENT_TYPE_IDS.GRAFCET_TRANSITION);
    for (const tr of transitions) {
      const cond = typeof tr.params.condition === 'string' ? tr.params.condition.trim() : '';
      if (!cond) {
        push(
          'ERC_GRAFCET_EMPTY_TRANSITION',
          'error',
          page.id,
          `GRAFCET transition "${tr.designation}" has an empty receptivity condition.`,
          { componentId: tr.id }
        );
      }
    }
  }

  return diagnostics;
}
