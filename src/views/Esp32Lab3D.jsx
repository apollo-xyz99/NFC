import React, { useState, useRef, useMemo, useEffect, Suspense } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, useGLTF, ContactShadows, Environment, Lightformer, Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  Cpu, Radio, RotateCw, Code2, Shuffle, RotateCcw, Plus, Minus, RefreshCw,
  CreditCard, Terminal, Trash2, Clock, Sparkles, CheckCircle2, AlertTriangle, Tag,
} from 'lucide-react';
import { getSbConfig } from '../lib/supabase';
import StudentPicker from '../components/StudentPicker';
import TimeSimControls from '../components/TimeSimControls';

// Exact pin coordinates measured from normalized esp32.glb (38-pin DevKitC, z=±0.794) & pn532.glb (x=1.42)
const WIRES = [
  {
    id: 'vcc',
    label: '3V3 ➔ VCC',
    espPin: '3V3',
    pnPin: 'VCC',
    role: 'ไฟเลี้ยง 3.3V (สายแดง)',
    color: '#ef4444',
    dotClass: 'bg-red-500',
    textClass: 'text-red-600 dark:text-red-400',
    points: [
      [-0.593, 0.81, -0.794],
      [-0.593, 1.45, -0.794],
      [0.45, 1.56, -0.45],
      [1.42, 1.08, -0.08],
      [1.42, 0.57, -0.08],
    ],
  },
  {
    id: 'gnd',
    label: 'GND ➔ GND',
    espPin: 'GND',
    pnPin: 'GND',
    role: 'กราวด์ร่วม (สายดำ)',
    color: '#1e293b',
    dotClass: 'bg-slate-700',
    textClass: 'text-slate-700 dark:text-slate-300',
    points: [
      [-0.593, 0.81, 0.794],
      [-0.593, 1.32, 0.794],
      [0.42, 1.38, 0.25],
      [1.42, 0.98, -0.25],
      [1.42, 0.57, -0.25],
    ],
  },
  {
    id: 'sda',
    label: 'GPIO21 ➔ SDA',
    espPin: 'D21',
    pnPin: 'SDA',
    role: 'I2C Data (สายเขียว)',
    color: '#22c55e',
    dotClass: 'bg-emerald-500',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    points: [
      [-1.473, 0.81, 0.794],
      [-1.473, 1.24, 0.794],
      [-0.05, 1.28, 0.45],
      [1.42, 0.96, 0.08],
      [1.42, 0.57, 0.08],
    ],
  },
  {
    id: 'scl',
    label: 'GPIO22 ➔ SCL',
    espPin: 'D22',
    pnPin: 'SCL',
    role: 'I2C Clock (สายเหลือง)',
    color: '#eab308',
    dotClass: 'bg-amber-400',
    textClass: 'text-amber-600 dark:text-amber-400',
    points: [
      [-0.945, 0.81, 0.794],
      [-0.945, 1.16, 0.794],
      [0.25, 1.18, 0.54],
      [1.42, 0.9, 0.25],
      [1.42, 0.57, 0.25],
    ],
  },
];

function CadModel({ url, position, rotation = [0, 0, 0], normalizeLength, onClick }) {
  const { scene } = useGLTF(url);
  const group = useMemo(() => {
    const c = scene.clone(true);
    c.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    const wrapper = new THREE.Group();
    wrapper.add(c);
    if (normalizeLength) {
      c.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(c);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxHoriz = Math.max(size.x, size.z) || 1;
      const scale = normalizeLength / maxHoriz;
      c.scale.setScalar(scale);
      c.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    }
    return wrapper;
  }, [scene, normalizeLength]);
  return <primitive object={group} position={position} rotation={rotation} onClick={onClick} />;
}

function GlowingLed({ position, color, active = true, pulse = false, intensity = 3.2, lightPower = 0.8 }) {
  const haloRef = useRef();
  const lightRef = useRef();

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const factor = !active ? 0.05 : pulse ? 0.65 + 0.35 * Math.sin(t * 5) : 1;
    if (haloRef.current) {
      haloRef.current.scale.setScalar(active ? (pulse ? 1.1 + 0.35 * Math.sin(t * 5) : 1.15) : 0.01);
      haloRef.current.material.opacity = active ? 0.38 * factor : 0;
    }
    if (lightRef.current) {
      lightRef.current.intensity = active ? lightPower * factor : 0;
    }
  });

  return (
    <group position={position}>
      {/* SMD LED Dome Core */}
      <mesh>
        <sphereGeometry args={[0.058, 16, 16]} />
        <meshStandardMaterial
          color={active ? color : '#334155'}
          emissive={color}
          emissiveIntensity={active ? intensity : 0.05}
          toneMapped={false}
        />
      </mesh>
      {/* Translucent Glow Halo */}
      <mesh ref={haloRef}>
        <sphereGeometry args={[0.13, 16, 16]} />
        <meshBasicMaterial color={color} transparent opacity={0.35} depthWrite={false} />
      </mesh>
      {/* Real Local Point Light reflecting onto PCB */}
      <pointLight ref={lightRef} color={color} distance={1.8} decay={2} intensity={active ? lightPower : 0} />
    </group>
  );
}

function JumperWire({ wire, highlighted, anyHighlighted, pulsing, showPins }) {
  const pulseRef = useRef();
  const { curve, geometry } = useMemo(() => {
    const c = new THREE.CatmullRomCurve3(wire.points.map((p) => new THREE.Vector3(...p)));
    const g = new THREE.TubeGeometry(c, 48, 0.034, 10, false);
    return { curve: c, geometry: g };
  }, [wire.points]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame(({ clock }) => {
    if (pulseRef.current && pulsing) {
      const t = 1 - ((clock.getElapsedTime() * 1.9) % 1);
      const pos = curve.getPointAt(t);
      pulseRef.current.position.copy(pos);
    }
  });

  const opacity = !anyHighlighted || highlighted ? 1 : 0.2;
  const start = wire.points[0];
  const end = wire.points[wire.points.length - 1];

  return (
    <group>
      <mesh geometry={geometry} castShadow>
        <meshStandardMaterial
          color={wire.color}
          roughness={0.32}
          metalness={0.08}
          emissive={wire.color}
          emissiveIntensity={highlighted || pulsing ? 0.7 : 0.06}
          transparent
          opacity={opacity}
        />
      </mesh>
      {/* Realistic Dupont Connector Housing + Color Collar at ESP32 Pin */}
      <group position={[start[0], start[1] - 0.04, start[2]]}>
        <mesh>
          <boxGeometry args={[0.11, 0.2, 0.11]} />
          <meshStandardMaterial color="#18181b" roughness={0.55} transparent opacity={opacity} />
        </mesh>
        <mesh position={[0, 0.11, 0]}>
          <cylinderGeometry args={[0.042, 0.048, 0.06, 12]} />
          <meshStandardMaterial color={wire.color} roughness={0.35} transparent opacity={opacity} />
        </mesh>
      </group>
      {/* Realistic Dupont Connector Housing + Color Collar at PN532 Pin */}
      <group position={[end[0], end[1] - 0.03, end[2]]}>
        <mesh>
          <boxGeometry args={[0.11, 0.2, 0.11]} />
          <meshStandardMaterial color="#18181b" roughness={0.55} transparent opacity={opacity} />
        </mesh>
        <mesh position={[0, 0.11, 0]}>
          <cylinderGeometry args={[0.042, 0.048, 0.06, 12]} />
          <meshStandardMaterial color={wire.color} roughness={0.35} transparent opacity={opacity} />
        </mesh>
      </group>
      {/* Pin Micro-Badges (when toggled or wire highlighted) */}
      {(showPins || highlighted) && (
        <>
          <Html position={[start[0], start[1] + 0.24, start[2]]} center distanceFactor={9} pointerEvents="none">
            <span className="px-1.5 py-0.5 rounded-md bg-slate-900/90 text-white font-mono text-[9px] font-bold shadow-xs border border-white/20 whitespace-nowrap">
              {wire.espPin}
            </span>
          </Html>
          <Html position={[end[0], end[1] + 0.24, end[2]]} center distanceFactor={9} pointerEvents="none">
            <span className="px-1.5 py-0.5 rounded-md bg-slate-900/90 text-white font-mono text-[9px] font-bold shadow-xs border border-white/20 whitespace-nowrap">
              {wire.pnPin}
            </span>
          </Html>
        </>
      )}
      {/* Glowing data pulse sphere during scan */}
      {pulsing && (
        <mesh ref={pulseRef}>
          <sphereGeometry args={[0.085, 16, 16]} />
          <meshStandardMaterial color="#ffffff" emissive={wire.color} emissiveIntensity={3.0} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

function NfcStudentCard3D({ student, uid, isTapping, onTap }) {
  const groupRef = useRef();

  const cardTexture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');

    // Clean bright student ID card design
    const grad = ctx.createLinearGradient(0, 0, 512, 320);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(1, '#f0fdfa');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 320);

    // Header band
    const hdr = ctx.createLinearGradient(0, 0, 512, 0);
    hdr.addColorStop(0, '#0f766e');
    hdr.addColorStop(1, '#0d9488');
    ctx.fillStyle = hdr;
    ctx.fillRect(0, 0, 512, 74);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('NFC STUDENT SMART CARD', 26, 46);

    // Gold chip
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.roundRect(30, 108, 72, 54, 10);
    ctx.fill();
    ctx.strokeStyle = '#fef3c7';
    ctx.lineWidth = 2;
    ctx.strokeRect(42, 118, 48, 34);

    // Contactless wave arcs
    ctx.strokeStyle = '#0d9488';
    ctx.lineWidth = 5;
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(430, 138, i * 14, -Math.PI / 3, Math.PI / 3);
      ctx.stroke();
    }

    // Student info
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(student?.full_name || 'บัตรทดสอบ NFC', 30, 212);

    ctx.fillStyle = '#475569';
    ctx.font = '20px sans-serif';
    ctx.fillText(
      student ? `${student.student_code} • ${student.class_level || ''}` : 'คลิกบัตรเพื่อแตะสแกน',
      30,
      248
    );

    ctx.fillStyle = '#0f766e';
    ctx.font = 'bold 22px monospace';
    ctx.fillText(`UID: ${uid || 'XX XX XX XX'}`, 30, 290);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [student, uid]);

  useEffect(() => () => cardTexture.dispose(), [cardTexture]);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const t = clock.getElapsedTime();
    const targetY = isTapping ? 0.64 : 1.72 + Math.sin(t * 2.2) * 0.08;
    const targetRotZ = isTapping ? 0 : -0.14 + Math.sin(t * 1.4) * 0.03;
    const targetRotX = isTapping ? 0 : 0.1;

    groupRef.current.position.y += (targetY - groupRef.current.position.y) * 0.16;
    groupRef.current.rotation.z += (targetRotZ - groupRef.current.rotation.z) * 0.16;
    groupRef.current.rotation.x += (targetRotX - groupRef.current.rotation.x) * 0.16;
  });

  return (
    <group
      ref={groupRef}
      position={[2.55, 1.72, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onTap();
      }}
      onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => { document.body.style.cursor = 'auto'; }}
    >
      {/* Card Body */}
      <mesh castShadow receiveShadow>
        <boxGeometry args={[2.1, 0.045, 1.32]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.25} metalness={0.05} />
      </mesh>
      {/* Printed Top Face */}
      <mesh position={[0, 0.024, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.06, 1.28]} />
        <meshStandardMaterial map={cardTexture} roughness={0.22} metalness={0.05} />
      </mesh>
    </group>
  );
}

function NfcWaveRings({ active, color }) {
  const ring1 = useRef();
  const ring2 = useRef();

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    [ring1, ring2].forEach((r, idx) => {
      if (!r.current) return;
      if (!active) {
        r.current.scale.setScalar(0.001);
        return;
      }
      const p = (t * 2.2 + idx * 0.5) % 1;
      r.current.scale.setScalar(0.45 + p * 1.35);
      r.current.material.opacity = (1 - p) * 0.75;
    });
  });

  return (
    <group position={[2.55, 0.62, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <mesh ref={ring1}>
        <ringGeometry args={[0.72, 0.82, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={ring2}>
        <ringGeometry args={[0.72, 0.82, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

function HardwareScene({
  darkMode,
  highlightedWire,
  isTapping,
  ledStatusColor,
  student,
  uid,
  onTap,
  controlsRef,
  autoRotate,
  showPins,
}) {
  const bg = darkMode ? '#0b1120' : '#f7f3eb';
  const gridMain = darkMode ? '#1e293b' : '#ddd4c4';
  const gridSub = darkMode ? '#162033' : '#ebe4d8';

  return (
    <>
      <color attach="background" args={[bg]} />
      <ambientLight intensity={darkMode ? 0.55 : 0.8} />
      <directionalLight position={[6, 10, 7]} intensity={1.1} castShadow shadow-mapSize={[1024, 1024]} />
      <directionalLight position={[-6, 5, -5]} intensity={0.4} color="#e0f2fe" />

      {/* Local Procedural Studio Environment (No external HDR fetch!) */}
      <Environment resolution={128}>
        <Lightformer intensity={2} rotation-x={Math.PI / 2} position={[0, 5, 0]} scale={[10, 10, 1]} />
        <Lightformer intensity={1.2} rotation-y={Math.PI / 2} position={[-6, 2, 0]} scale={[8, 4, 1]} color="#f0fdfa" />
        <Lightformer intensity={1.2} rotation-y={-Math.PI / 2} position={[6, 2, 0]} scale={[8, 4, 1]} color="#fff7ed" />
      </Environment>

      {/* Studio Isometric Grid Floor */}
      <gridHelper args={[20, 28, gridMain, gridSub]} position={[0, 0.001, 0]} />
      <ContactShadows position={[0, 0.005, 0]} opacity={darkMode ? 0.45 : 0.28} scale={14} blur={2.1} far={4} />

      {/* Real PBR CAD Model 1: ESP32-WROOM-32 DevKitC (38-pin) */}
      <Suspense fallback={null}>
        <CadModel url="/models/esp32.glb?v=2" position={[-2.2, 0, 0]} normalizeLength={3.4} />
      </Suspense>

      {/* ESP32 Physical SMD LEDs (Exact positions from mat 20 & mat 24) */}
      <GlowingLed position={[-2.944, 0.76, -0.487]} color="#ef4444" active intensity={3.8} lightPower={0.75} />
      <GlowingLed
        position={[-2.944, 0.76, -0.318]}
        color="#38bdf8"
        active
        pulse={!isTapping}
        intensity={isTapping ? 5.2 : 3.2}
        lightPower={isTapping ? 1.6 : 0.75}
      />

      {/* Real PBR CAD Model 2: PN532 NFC Module */}
      <Suspense fallback={null}>
        <CadModel
          url="/models/pn532.glb?v=2"
          position={[2.4, 0.12, 0]}
          onClick={(e) => {
            e.stopPropagation();
            onTap();
          }}
        />
      </Suspense>

      {/* Crisp Silkscreen NFC Antenna Coil Lines on top of PN532 PCB */}
      <group position={[2.52, 0.568, 0.02]} rotation={[-Math.PI / 2, 0, 0]}>
        {[2.15, 1.92, 1.7].map((s, idx) => (
          <lineLoop key={idx}>
            <bufferGeometry>
              <bufferAttribute
                attach="attributes-position"
                count={4}
                array={new Float32Array([
                  -s / 2, -s * 0.48, 0,
                  s / 2, -s * 0.48, 0,
                  s / 2, s * 0.48, 0,
                  -s / 2, s * 0.48, 0,
                ])}
                itemSize={3}
              />
            </bufferGeometry>
            <lineBasicMaterial color="#fde68a" opacity={0.8} transparent />
          </lineLoop>
        ))}
      </group>

      {/* PN532 LEDs: Steady Red PWR + Bright Status/READ LED */}
      <GlowingLed position={[1.68, 0.59, -0.96]} color="#ef4444" active intensity={3.6} lightPower={0.65} />
      <GlowingLed
        position={[1.68, 0.59, -0.68]}
        color={ledStatusColor === '#475569' ? '#14b8a6' : ledStatusColor}
        active={isTapping || ledStatusColor !== '#475569'}
        pulse={isTapping}
        intensity={4.5}
        lightPower={1.5}
      />

      {/* 4 Curved 3D Jumper Wires Snapped to Exact Pins */}
      {WIRES.map((w) => (
        <JumperWire
          key={w.id}
          wire={w}
          highlighted={highlightedWire === w.id}
          anyHighlighted={Boolean(highlightedWire)}
          pulsing={isTapping && (w.id === 'sda' || w.id === 'scl')}
          showPins={showPins}
        />
      ))}

      {/* 3D Animated NFC Student Card */}
      <NfcStudentCard3D student={student} uid={uid} isTapping={isTapping} onTap={onTap} />
      <NfcWaveRings active={isTapping} color={ledStatusColor === '#475569' ? '#14b8a6' : ledStatusColor} />

      {/* Minimal Floating 3D Callouts Positioned Outside the Boards */}
      <Html position={[-2.2, 0.85, -1.65]} center distanceFactor={10} pointerEvents="none">
        <div className="px-2.5 py-1 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-md text-[10px] whitespace-nowrap select-none">
          <div className="font-bold text-slate-900 dark:text-white">ESP32-WROOM-32</div>
          <div className="text-[9px] text-emerald-600 dark:text-emerald-400 font-mono">WiFi • IP 192.168.1.105</div>
        </div>
      </Html>

      <Html position={[2.7, 0.5, 1.9]} center distanceFactor={10} pointerEvents="none">
        <div className="px-2.5 py-1 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-teal-200 dark:border-teal-800 shadow-md text-[10px] whitespace-nowrap select-none">
          <div className="font-bold text-teal-800 dark:text-teal-300">PN532 NFC V3 (I2C)</div>
          <div className="text-[9px] text-slate-500 dark:text-slate-400">คลิกบัตร/บอร์ดเพื่อแตะสแกน</div>
        </div>
      </Html>

      <OrbitControls
        ref={controlsRef}
        makeDefault
        target={[0.1, 0.45, 0]}
        enableDamping
        dampingFactor={0.08}
        autoRotate={autoRotate}
        autoRotateSpeed={1.2}
        minDistance={3.8}
        maxDistance={15}
        maxPolarAngle={Math.PI / 2 - 0.04}
      />
    </>
  );
}

useGLTF.preload('/models/esp32.glb?v=2');
useGLTF.preload('/models/pn532.glb?v=2');

export default function Esp32Lab3D({
  darkMode,
  students = [],
  timeSim,
  isAdmin,
  onRunScan,
  onSetTimeSim,
  onResetSimDay,
  showToast,
}) {
  const [selectedUid, setSelectedUid] = useState('');
  const [highlightedWire, setHighlightedWire] = useState(null);
  const [isTapping, setIsTapping] = useState(false);
  const [ledColor, setLedColor] = useState('#475569');
  const [autoRotate, setAutoRotate] = useState(false);
  const [showPins, setShowPins] = useState(true);
  const [lastScanResult, setLastScanResult] = useState(null);
  const [logs, setLogs] = useState([
    'rst:0x1 (POWERON_RESET), boot:0x13 (SPI_FAST_FLASH_BOOT)',
    'Found chip PN532 | Firmware ver. 1.6 (I2C: SDA=GPIO21, SCL=GPIO22)',
    '✔ WiFi เชื่อมต่อแล้ว IP: 192.168.1.105 (3D Hardware Lab)',
    'ทดสอบ Supabase: HTTP 200 • พร้อมสแกนบัตร NFC',
  ]);
  const controlsRef = useRef();
  const logBoxRef = useRef();

  // Auto-select first paired student for effortless 1-click testing
  useEffect(() => {
    if (!selectedUid && students.length > 0) {
      const paired = students.find((s) => s.card_uid);
      if (paired) setSelectedUid(paired.card_uid);
    }
  }, [students, selectedUid]);

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logs]);

  const pairedStudents = useMemo(() => students.filter((s) => s.card_uid), [students]);
  const activeStudent = useMemo(
    () => students.find((s) => (s.card_uid || '').toUpperCase() === selectedUid.trim().toUpperCase()),
    [students, selectedUid]
  );

  const appendLog = (line) => setLogs((prev) => [...prev.slice(-60), line]);

  const handleResetBoard = () => {
    setLedColor('#38bdf8');
    setLogs([
      'rst:0x1 (POWERON_RESET), boot:0x13 (SPI_FAST_FLASH_BOOT)',
      'Found chip PN532 | Firmware ver. 1.6',
      'เชื่อมต่อ WiFi.....',
    ]);
    setTimeout(() => {
      setLogs((prev) => [
        ...prev,
        '✔ WiFi เชื่อมต่อแล้ว IP: 192.168.1.105 (3D Hardware Lab)',
        'ทดสอบ Supabase: HTTP 200',
        '✔ เชื่อมต่อ Supabase ได้ และคีย์ถูกต้อง — พร้อมสแกนบัตร NFC',
      ]);
      setLedColor('#475569');
    }, 350);
  };

  const handleRandomCard = () => {
    const h = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0').toUpperCase();
    const uid = `${h()} ${h()} ${h()} ${h()}`;
    setSelectedUid(uid);
    showToast(`สุ่มบัตรแปลกปลอม: ${uid} กดแตะบัตรเพื่อทดสอบ`, 'info', 2500);
  };

  const handleTapCard = async () => {
    const uid = selectedUid.trim().toUpperCase();
    if (!uid) {
      return showToast('กรุณาเลือกนักเรียนหรือพิมพ์รหัส UID บัตร NFC ก่อนแตะ', 'warning');
    }
    if (isTapping) return;

    setIsTapping(true);
    setLedColor('#14b8a6');
    appendLog('----------------------------------------');
    appendLog(`UID: ${uid}`);
    appendLog('I2C SDA/SCL ➔ ESP32 ➔ POST /rest/v1/rpc/record_scan');

    const data = await onRunScan(uid);
    setLastScanResult(data);

    if (data) {
      const st = data.status || '';
      const c =
        st === 'in' || st === 'out'
          ? '#10b981'
          : st === 'already_in' || st === 'already_out' || st === 'saturday' || st === 'sunday'
          ? '#f59e0b'
          : '#ef4444';
      setLedColor(c);
      appendLog(`HTTP 200 -> [${st}] ${data.message || ''}`);
    } else {
      setLedColor('#ef4444');
      appendLog('HTTP ERR -> ส่งข้อมูลไม่สำเร็จ');
    }

    setTimeout(() => setIsTapping(false), 700);
    setTimeout(() => setLedColor('#475569'), 2200);
  };

  const handleResetView = () => {
    if (!controlsRef.current) return;
    controlsRef.current.object.position.set(5.4, 5.2, 6.8);
    controlsRef.current.target.set(0.1, 0.45, 0);
    controlsRef.current.update();
  };

  const handleZoom = (factor) => {
    if (!controlsRef.current) return;
    const cam = controlsRef.current.object;
    const tgt = controlsRef.current.target;
    const offset = cam.position.clone().sub(tgt).multiplyScalar(factor);
    if (offset.length() >= 3.8 && offset.length() <= 15) {
      cam.position.copy(tgt).add(offset);
      controlsRef.current.update();
    }
  };

  const handleCopySketch = async () => {
    const { url, key } = getSbConfig();
    const snippet = `// ESP32 DevKit V1 + PN532 NFC (I2C: SDA=GPIO21, SCL=GPIO22)
const char* WIFI_SSID = "Wokwi-GUEST";
const char* WIFI_PASS = "";
const char* SB_URL    = "${url}";
const char* SB_KEY    = "${key}";`;
    try {
      await navigator.clipboard.writeText(snippet);
      showToast('คัดลอกค่าเชื่อมต่อและขา I2C สำหรับ sketch.ino แล้ว!', 'success');
    } catch {
      showToast('ไม่สามารถคัดลอกได้ กรุณาดูไฟล์ sketch.ino ในโปรเจกต์', 'warning');
    }
  };

  return (
    <div className="space-y-5">
      {/* Main Studio Card (Light Theme Default + Dark Mode Ready) */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {/* Header Bar */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-50 dark:bg-teal-950 text-teal-600 dark:text-teal-400 border border-teal-200 dark:border-teal-800 flex items-center justify-center flex-none">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base flex items-center gap-2">
                ห้องทดลองจำลอง ESP32 + PN532 NFC (3D CAD จริง)
                <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live Supabase
                </span>
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                ลากหมุนโมเดล 3D ได้ 360° • คลิกที่บัตรหรือโมดูล PN532 เพื่อแตะสแกนเข้าฐานข้อมูลจริง
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetBoard}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5 text-amber-500" />
              Reset (EN)
            </button>
            <button
              type="button"
              onClick={handleCopySketch}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white shadow-xs transition flex items-center gap-1.5 cursor-pointer"
            >
              <Code2 className="w-3.5 h-3.5" />
              คัดลอก sketch.ino
            </button>
          </div>
        </div>

        {/* Body Grid: 3D Stage (Left) + Easy Controls & Serial Monitor (Right) */}
        <div className="grid grid-cols-1 xl:grid-cols-12">
          {/* Left: 3D Interactive CAD Viewport + Wiring Legend */}
          <div className="xl:col-span-7 p-4 sm:p-5 border-b xl:border-b-0 xl:border-r border-slate-200 dark:border-slate-800 space-y-4 bg-slate-50/40 dark:bg-slate-950/40">
            <div className="relative w-full h-[360px] sm:h-[420px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-inner">
              <Canvas shadows camera={{ position: [5.4, 5.2, 6.8], fov: 36 }}>
                <HardwareScene
                  darkMode={darkMode}
                  highlightedWire={highlightedWire}
                  isTapping={isTapping}
                  ledStatusColor={ledColor}
                  student={activeStudent}
                  uid={selectedUid}
                  onTap={handleTapCard}
                  controlsRef={controlsRef}
                  autoRotate={autoRotate}
                  showPins={showPins}
                />
              </Canvas>

              {/* Top-left Status Chip */}
              <div className="pointer-events-none absolute top-3 left-3 px-3 py-1.5 rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-xs border border-slate-200 dark:border-slate-700 shadow-xs text-[11px] flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-teal-600" />
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {highlightedWire
                    ? WIRES.find((w) => w.id === highlightedWire)?.role
                    : isTapping
                    ? 'กำลังส่งสัญญาณ I2C (SDA/SCL)...'
                    : 'คลิกที่บัตร 3D หรือปุ่มด้านขวาเพื่อแตะสแกน'}
                </span>
              </div>

              {/* Bottom Camera Toolbar (Learn-ESP32 Style) */}
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs px-2 py-1 rounded-full border border-slate-200 dark:border-slate-700 shadow-md text-slate-700 dark:text-slate-200">
                <button
                  type="button"
                  onClick={handleResetView}
                  title="รีเซ็ตมุมกล้อง"
                  aria-label="รีเซ็ตมุมกล้อง"
                  className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setAutoRotate((v) => !v)}
                  title="หมุนอัตโนมัติ"
                  aria-label="หมุนอัตโนมัติ"
                  className={`p-1.5 rounded-full transition cursor-pointer ${
                    autoRotate
                      ? 'bg-teal-100 dark:bg-teal-900 text-teal-700 dark:text-teal-300'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowPins((v) => !v)}
                  title="แสดง/ซ่อนชื่อขา Pin"
                  aria-label="แสดงหรือซ่อนชื่อขา Pin"
                  className={`p-1.5 rounded-full transition cursor-pointer ${
                    showPins
                      ? 'bg-teal-100 dark:bg-teal-900 text-teal-700 dark:text-teal-300'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5" />
                </button>
                <div className="w-px h-3.5 bg-slate-200 dark:bg-slate-700 mx-0.5" />
                <button
                  type="button"
                  onClick={() => handleZoom(0.84)}
                  title="ซูมเข้า"
                  aria-label="ซูมเข้า"
                  className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleZoom(1.18)}
                  title="ซูมออก"
                  aria-label="ซูมออก"
                  className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Interactive 4-Wire Pinout Legend */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {WIRES.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onMouseEnter={() => setHighlightedWire(w.id)}
                  onMouseLeave={() => setHighlightedWire(null)}
                  onClick={() => setHighlightedWire((prev) => (prev === w.id ? null : w.id))}
                  className={`p-2.5 rounded-2xl border text-left transition cursor-pointer ${
                    highlightedWire === w.id
                      ? 'bg-teal-50 dark:bg-teal-950/60 border-teal-400 shadow-xs'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className={`flex items-center gap-1.5 font-bold font-mono text-[11px] ${w.textClass}`}>
                    <span className={`w-2.5 h-2.5 rounded-full flex-none ${w.dotClass}`} />
                    {w.label}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{w.role}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Right: Easy 3-Step Testing Controls + Live Serial Monitor */}
          <div className="xl:col-span-5 p-4 sm:p-5 flex flex-col justify-between gap-4 text-xs">
            <div className="space-y-4">
              {/* Step 1: Select Card */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4 text-teal-600" />
                    1. เลือกบัตร NFC ที่จะแตะ
                  </span>
                  <button
                    type="button"
                    onClick={handleRandomCard}
                    className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Shuffle className="w-3 h-3" />
                    สุ่มบัตรแปลกปลอม
                  </button>
                </div>

                <StudentPicker
                  students={pairedStudents}
                  value={selectedUid}
                  valueKey="card_uid"
                  onChange={(uidVal) => uidVal && setSelectedUid(uidVal)}
                  placeholder={`เลือกนักเรียนที่มีบัตร (${pairedStudents.length} คน)...`}
                  emptyText="ไม่พบนักเรียนที่มีบัตร NFC"
                />

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={selectedUid}
                    onChange={(e) => setSelectedUid(e.target.value.toUpperCase())}
                    placeholder="พิมพ์ UID เช่น 32 ED 71 6C"
                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono uppercase text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-teal-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleTapCard}
                    disabled={isTapping}
                    className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-bold shadow-sm transition flex items-center gap-1.5 cursor-pointer flex-none"
                  >
                    <Radio className={`w-4 h-4 ${isTapping ? 'animate-ping' : ''}`} />
                    {isTapping ? 'กำลังแตะ...' : 'แตะบัตรเลย'}
                  </button>
                </div>

                {lastScanResult && (
                  <div
                    className={`p-2.5 rounded-xl border text-[11px] flex items-center gap-2 ${
                      ['in', 'out'].includes(lastScanResult.status)
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                        : 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    {['in', 'out'].includes(lastScanResult.status) ? (
                      <CheckCircle2 className="w-4 h-4 flex-none" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 flex-none" />
                    )}
                    <span className="truncate font-medium">
                      {lastScanResult.full_name ? `${lastScanResult.full_name}: ` : ''}
                      {lastScanResult.message}
                    </span>
                  </div>
                )}
              </div>

              {/* Step 2: Custom Date & Time Simulation */}
              <TimeSimControls
                timeSim={timeSim}
                onSetTimeSim={onSetTimeSim}
                onResetSimDay={onResetSimDay}
                isAdmin={isAdmin}
                title="2. จำลองวันและเวลาสแกน (Admin)"
              />
            </div>

            {/* Velxio-Style Serial Monitor */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-900 text-emerald-400 overflow-hidden flex flex-col min-h-[170px]">
              <div className="px-3 py-2 bg-slate-800/90 border-b border-slate-700 flex items-center justify-between text-[11px] text-slate-300">
                <div className="flex items-center gap-2 font-mono">
                  <Terminal className="w-3.5 h-3.5 text-teal-400" />
                  <span>Serial Monitor (115200 baud)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  className="text-[10px] text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear
                </button>
              </div>
              <pre
                ref={logBoxRef}
                className="flex-1 p-3 font-mono text-[11px] leading-relaxed overflow-y-auto max-h-[180px] whitespace-pre-wrap custom-scroll"
              >
                {logs.join('\n')}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
