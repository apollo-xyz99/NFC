import React, { useState, useRef, useMemo, useEffect, Suspense } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, useGLTF, ContactShadows, Environment, Lightformer, Html } from '@react-three/drei';
import * as THREE from 'three';
import QRCode from 'qrcode';
import {
  Cpu, Radio, RotateCw, Code2, Shuffle, RotateCcw, Plus, Minus, RefreshCw,
  CreditCard, Terminal, Trash2, Clock, Sparkles, CheckCircle2, AlertTriangle, Tag,
  Power, Wifi, WifiOff, HardDrive, Download, Camera, QrCode,
} from 'lucide-react';
import { getSbConfig } from '../lib/supabase';
import { DEFAULT_QR_CONFIG, buildQrPayload, parseAndVerifyQrPayload } from '../lib/qrToken';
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
  {
    id: 'cam_5v',
    label: '5V ➔ CAM 5V',
    espPin: '5V OUT',
    pnPin: 'CAM 5V',
    role: 'ไฟเลี้ยง ESP32-CAM 5V (สายส้มแดง)',
    color: '#f97316',
    dotClass: 'bg-orange-500',
    textClass: 'text-orange-600 dark:text-orange-400',
    points: [
      [-5.02, 0.34, 0.95],
      [-4.2, 0.36, 1.85],
      [-2.4, 0.42, 2.35],
      [-0.55, 0.95, 2.18],
      [-0.18, 0.66, 2.02],
    ],
  },
  {
    id: 'cam_gnd',
    label: 'GND ➔ CAM GND',
    espPin: 'GND',
    pnPin: 'CAM GND',
    role: 'กราวด์ ESP32-CAM (สายเทาดำ)',
    color: '#334155',
    dotClass: 'bg-slate-600',
    textClass: 'text-slate-600 dark:text-slate-400',
    points: [
      [-5.02, 0.26, 1.12],
      [-4.1, 0.28, 2.05],
      [-2.35, 0.34, 2.52],
      [-0.65, 0.85, 2.3],
      [-0.36, 0.66, 2.02],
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

function PowerSupply3D({ powerOn, onTogglePower, showPins }) {
  const pulseRef = useRef();
  const { curve, cableGeo } = useMemo(() => {
    const c = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-5.05, 0.34, 0.55),
      new THREE.Vector3(-4.72, 0.22, 0.42),
      new THREE.Vector3(-4.48, 0.42, 0.16),
      new THREE.Vector3(-4.22, 0.72, 0.03),
      new THREE.Vector3(-3.92, 0.78, 0),
    ]);
    return { curve: c, cableGeo: new THREE.TubeGeometry(c, 40, 0.048, 12, false) };
  }, []);

  useEffect(() => () => cableGeo.dispose(), [cableGeo]);

  useFrame(({ clock }) => {
    if (pulseRef.current && powerOn) {
      const t = (clock.getElapsedTime() * 0.7) % 1;
      pulseRef.current.position.copy(curve.getPointAt(t));
    }
  });

  const labelTex = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 256, 128);
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(0, 0, 256, 30);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('5V 2A DC POWER BANK', 18, 21);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 18px monospace';
    ctx.fillText('USB OUT • 5.0V', 18, 68);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '14px sans-serif';
    ctx.fillText('คลิกสวิตช์เปิด/ปิดไฟ', 18, 102);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);

  useEffect(() => () => labelTex.dispose(), [labelTex]);

  return (
    <group>
      {/* 5V Power Supply / Power Bank Unit */}
      <group position={[-5.65, 0, 0.62]}>
        {/* Main Matte Enclosure */}
        <mesh position={[0, 0.28, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.25, 0.56, 1.55]} />
          <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.18} />
        </mesh>
        {/* Top Printed Spec Label */}
        <mesh position={[0, 0.564, 0.14]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.05, 0.65]} />
          <meshStandardMaterial map={labelTex} roughness={0.35} />
        </mesh>
        {/* Metallic USB-A Output Port Facing Right */}
        <mesh position={[0.63, 0.34, -0.07]}>
          <boxGeometry args={[0.08, 0.16, 0.32]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.8} roughness={0.25} />
        </mesh>
        {/* USB-A Plug Boot */}
        <mesh position={[0.74, 0.34, -0.07]} castShadow>
          <boxGeometry args={[0.24, 0.19, 0.30]} />
          <meshStandardMaterial color="#0f172a" roughness={0.5} />
        </mesh>
        {/* 5V Power Status LED */}
        <GlowingLed
          position={[0.38, 0.58, -0.52]}
          color="#22c55e"
          active={powerOn}
          intensity={3.6}
          lightPower={0.7}
        />
        {/* Clickable Physical Rocker Power Switch (ON/OFF) */}
        <group
          position={[-0.22, 0.57, -0.48]}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePower();
          }}
          onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
          onPointerOut={() => { document.body.style.cursor = 'auto'; }}
        >
          {/* Switch bezel */}
          <mesh>
            <boxGeometry args={[0.42, 0.06, 0.28]} />
            <meshStandardMaterial color="#0f172a" roughness={0.5} />
          </mesh>
          {/* Tilted rocker cap */}
          <mesh position={[0, 0.06, 0]} rotation={[0, 0, powerOn ? -0.18 : 0.18]}>
            <boxGeometry args={[0.34, 0.09, 0.21]} />
            <meshStandardMaterial
              color={powerOn ? '#10b981' : '#ef4444'}
              emissive={powerOn ? '#10b981' : '#ef4444'}
              emissiveIntensity={0.45}
              roughness={0.3}
            />
          </mesh>
          {showPins && (
            <Html position={[0, 0.26, 0]} center distanceFactor={9} pointerEvents="none">
              <span className={`px-1.5 py-0.5 rounded-md font-mono text-[9px] font-bold shadow-xs border whitespace-nowrap ${
                powerOn
                  ? 'bg-emerald-600 text-white border-emerald-400'
                  : 'bg-rose-600 text-white border-rose-400'
              }`}>
                5V {powerOn ? 'ON' : 'OFF'}
              </span>
            </Html>
          )}
        </group>
      </group>

      {/* Curved USB Power Cable to ESP32 Micro-USB Port */}
      <mesh geometry={cableGeo} castShadow>
        <meshStandardMaterial
          color="#18181b"
          roughness={0.45}
          metalness={0.12}
          emissive={powerOn ? '#f97316' : '#000000'}
          emissiveIntensity={powerOn ? 0.12 : 0}
        />
      </mesh>
      {/* Micro-USB Plug Housing Inserted into ESP32 Port (-3.90, 0.78, 0) */}
      <mesh position={[-4.03, 0.78, 0]} castShadow>
        <boxGeometry args={[0.30, 0.16, 0.34]} />
        <meshStandardMaterial color="#0f172a" roughness={0.45} />
      </mesh>
      {/* Subtle 5V power flow dot */}
      {powerOn && (
        <mesh ref={pulseRef}>
          <sphereGeometry args={[0.065, 12, 12]} />
          <meshStandardMaterial color="#fef08a" emissive="#f97316" emissiveIntensity={2.6} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

function Esp32TactileButtons({ powerOn, bootMode, onPressEn, onPressBoot, showPins }) {
  const [pressed, setPressed] = useState(null); // 'en' | 'boot' | null

  const trigger = (kind, fn) => {
    setPressed(kind);
    fn();
    setTimeout(() => setPressed(null), 220);
  };

  return (
    <group>
      {/* Physical EN (Reset) Tactile Button at exact CAD coordinate [-3.64, 0.835, -0.50] */}
      <group
        position={[-3.64, pressed === 'en' ? 0.81 : 0.84, -0.50]}
        onClick={(e) => {
          e.stopPropagation();
          trigger('en', onPressEn);
        }}
        onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { document.body.style.cursor = 'auto'; }}
      >
        <mesh>
          <cylinderGeometry args={[0.085, 0.085, 0.08, 16]} />
          <meshStandardMaterial
            color={pressed === 'en' ? '#f59e0b' : '#475569'}
            emissive="#f59e0b"
            emissiveIntensity={pressed === 'en' ? 0.9 : 0.12}
            roughness={0.35}
          />
        </mesh>
        {showPins && (
          <Html position={[0, 0.22, -0.14]} center distanceFactor={9} pointerEvents="none">
            <span className="px-1.5 py-0.5 rounded-md bg-amber-600/95 text-white font-mono text-[8px] font-bold shadow-xs border border-amber-300/60 whitespace-nowrap">
              EN (Reset)
            </span>
          </Html>
        )}
      </group>

      {/* Physical BOOT (IO0) Tactile Button at exact CAD coordinate [-3.64, 0.835, +0.50] */}
      <group
        position={[-3.64, pressed === 'boot' ? 0.81 : 0.84, 0.50]}
        onClick={(e) => {
          e.stopPropagation();
          trigger('boot', onPressBoot);
        }}
        onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { document.body.style.cursor = 'auto'; }}
      >
        <mesh>
          <cylinderGeometry args={[0.085, 0.085, 0.08, 16]} />
          <meshStandardMaterial
            color={bootMode && powerOn ? '#a855f7' : pressed === 'boot' ? '#818cf8' : '#475569'}
            emissive="#a855f7"
            emissiveIntensity={bootMode && powerOn ? 1.2 : pressed === 'boot' ? 0.8 : 0.12}
            roughness={0.35}
          />
        </mesh>
        {showPins && (
          <Html position={[0, 0.22, 0.14]} center distanceFactor={9} pointerEvents="none">
            <span className={`px-1.5 py-0.5 rounded-md font-mono text-[8px] font-bold shadow-xs border whitespace-nowrap ${
              bootMode && powerOn
                ? 'bg-purple-600 text-white border-purple-300'
                : 'bg-indigo-600/95 text-white border-indigo-300/60'
            }`}>
              BOOT (IO0)
            </span>
          </Html>
        )}
      </group>
    </group>
  );
}

function QrPhone3D({ student, qrPayload, isScanning, onScanQr }) {
  const groupRef = useRef();
  const [phoneTex, setPhoneTex] = useState(null);

  useEffect(() => {
    let alive = true;
    const draw = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');

      // Phone screen background
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, 320, 512);
      // Top teal status header
      const grad = ctx.createLinearGradient(0, 0, 320, 0);
      grad.addColorStop(0, '#0d9488');
      grad.addColorStop(1, '#4f46e5');
      ctx.fillStyle = grad;
      ctx.fillRect(14, 18, 292, 62);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText('SMART STUDENT QR', 56, 56);

      // White QR card
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(24, 98, 272, 286, 18);
      ctx.fill();

      try {
        const qrCanvas = document.createElement('canvas');
        await QRCode.toCanvas(qrCanvas, qrPayload || 'NFC_QR:DEMO', { width: 228, margin: 1 });
        ctx.drawImage(qrCanvas, 46, 114, 228, 228);
      } catch {}

      ctx.fillStyle = '#0f766e';
      ctx.font = 'bold 17px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(student?.student_code || '67219100009', 160, 368);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText((student?.full_name || 'นักเรียนทดสอบ').slice(0, 20), 160, 424);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '16px sans-serif';
      ctx.fillText(
        String(qrPayload || '').startsWith('NFC_DQR:') ? 'Dynamic QR • คลิกสแกน' : 'Static QR • คลิกสแกน',
        160,
        458
      );
      ctx.textAlign = 'left';

      if (!alive) return;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      setPhoneTex((prev) => {
        prev?.dispose();
        return tex;
      });
    };
    draw();
    return () => { alive = false; };
  }, [student?.full_name, student?.student_code, qrPayload]);

  useEffect(() => () => phoneTex?.dispose(), [phoneTex]);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const t = clock.getElapsedTime();
    const targetY = isScanning ? 1.56 : 2.12 + Math.sin(t * 2.0 + 1.1) * 0.06;
    const targetRotX = isScanning ? 0 : 0.22;
    groupRef.current.position.y += (targetY - groupRef.current.position.y) * 0.16;
    groupRef.current.rotation.x += (targetRotX - groupRef.current.rotation.x) * 0.16;
  });

  return (
    <group
      ref={groupRef}
      position={[-0.9, 2.12, 2.76]}
      onClick={(e) => {
        e.stopPropagation();
        onScanQr();
      }}
      onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => { document.body.style.cursor = 'auto'; }}
    >
      {/* Sleek Smartphone Frame */}
      <mesh castShadow receiveShadow>
        <boxGeometry args={[1.05, 0.08, 1.62]} />
        <meshStandardMaterial color="#1e293b" roughness={0.28} metalness={0.55} />
      </mesh>
      {/* Bottom-facing Screen (faces the OV2640 camera lens directly!) */}
      {phoneTex && (
        <mesh position={[0, -0.043, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.96, 1.52]} />
          <meshStandardMaterial map={phoneTex} emissive="#ffffff" emissiveMap={phoneTex} emissiveIntensity={0.45} roughness={0.18} />
        </mesh>
      )}
      {/* Top Preview Screen so user looking from above sees the QR clearly too! */}
      {phoneTex && (
        <mesh position={[0, 0.043, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.96, 1.52]} />
          <meshStandardMaterial map={phoneTex} emissive="#ffffff" emissiveMap={phoneTex} emissiveIntensity={0.38} roughness={0.18} />
        </mesh>
      )}
    </group>
  );
}

function QrScanBeam3D({ active }) {
  const coneRef = useRef();
  useFrame(({ clock }) => {
    if (!coneRef.current) return;
    if (!active) {
      coneRef.current.scale.setScalar(0.001);
      return;
    }
    const p = 0.88 + 0.12 * Math.sin(clock.getElapsedTime() * 14);
    coneRef.current.scale.set(p, 1, p);
  });
  return (
    <mesh ref={coneRef} position={[-0.9, 1.24, 2.76]} rotation={[Math.PI, 0, 0]}>
      <coneGeometry args={[0.58, 0.56, 4, 1, true]} />
      <meshBasicMaterial color="#10b981" transparent opacity={0.26} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}

function HardwareScene({
  darkMode,
  highlightedWire,
  isTapping,
  isCamScanning,
  camFlashOn,
  ledStatusColor,
  powerOn,
  wifiOnline,
  bootMode,
  offlineCount,
  student,
  uid,
  qrPayload,
  onTap,
  onScanQr,
  onTogglePower,
  onPressEn,
  onPressBoot,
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

      {/* 3D 5V USB Power Supply + Cable Plugged into ESP32 */}
      <PowerSupply3D powerOn={powerOn} onTogglePower={onTogglePower} showPins={showPins} />

      {/* Real PBR CAD Model 1: ESP32-WROOM-32 DevKitC (38-pin) */}
      <Suspense fallback={null}>
        <CadModel url="/models/esp32.glb?v=2" position={[-2.2, 0, 0]} normalizeLength={3.4} />
      </Suspense>

      {/* Interactive Physical EN (Reset) & BOOT (IO0) Tactile Buttons on ESP32 */}
      <Esp32TactileButtons
        powerOn={powerOn}
        bootMode={bootMode}
        onPressEn={onPressEn}
        onPressBoot={onPressBoot}
        showPins={showPins}
      />

      {/* ESP32 Physical SMD LEDs (Exact positions from mat 20 & mat 24) */}
      <GlowingLed position={[-2.944, 0.76, -0.487]} color="#ef4444" active={powerOn} intensity={3.8} lightPower={0.75} />
      <GlowingLed
        position={[-2.944, 0.76, -0.318]}
        color={bootMode ? '#a855f7' : !wifiOnline ? '#f59e0b' : '#38bdf8'}
        active={powerOn}
        pulse={powerOn && (!isTapping || !wifiOnline || bootMode)}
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
            <lineBasicMaterial color="#fde68a" opacity={powerOn ? 0.8 : 0.35} transparent />
          </lineLoop>
        ))}
      </group>

      {/* PN532 LEDs: Steady Red PWR + Bright Status/READ LED */}
      <GlowingLed position={[1.68, 0.59, -0.96]} color="#ef4444" active={powerOn} intensity={3.6} lightPower={0.65} />
      <GlowingLed
        position={[1.68, 0.59, -0.68]}
        color={ledStatusColor === '#475569' ? '#14b8a6' : ledStatusColor}
        active={powerOn && !bootMode && (isTapping || ledStatusColor !== '#475569')}
        pulse={powerOn && isTapping}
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
          pulsing={powerOn && !bootMode && isTapping && (w.id === 'sda' || w.id === 'scl')}
          showPins={showPins}
        />
      ))}

      {/* 3D Animated NFC Student Card */}
      <NfcStudentCard3D student={student} uid={uid} isTapping={isTapping} onTap={onTap} />
      <NfcWaveRings active={powerOn && !bootMode && isTapping} color={ledStatusColor === '#475569' ? '#14b8a6' : ledStatusColor} />

      {/* Real PBR CAD Model 3: ESP32-CAM (OV2640 Camera Module + 5050 Flash LED) */}
      <Suspense fallback={null}>
        <CadModel
          url="/models/esp32cam.glb?v=1"
          position={[-0.2, 0.04, 2.75]}
          normalizeLength={2.4}
          onClick={(e) => {
            e.stopPropagation();
            onScanQr();
          }}
        />
      </Suspense>

      {/* ESP32-CAM High-Power 5050 White Flash SMD LED at exact CAD pos [-0.2+0.738, 0.04+0.67, 2.75-0.581] */}
      <GlowingLed
        position={[0.538, 0.72, 2.169]}
        color={camFlashOn ? '#ffffff' : !wifiOnline ? '#f59e0b' : '#fef08a'}
        active={powerOn && (camFlashOn || !wifiOnline)}
        pulse={!camFlashOn && !wifiOnline}
        intensity={camFlashOn ? 9.5 : 2.2}
        lightPower={camFlashOn ? 3.4 : 0.45}
      />

      {/* 3D Smartphone Showing Student QR Code Above OV2640 Lens + Optical Scan Beam */}
      <QrPhone3D student={student} qrPayload={qrPayload} isScanning={isCamScanning} onScanQr={onScanQr} />
      <QrScanBeam3D active={powerOn && isCamScanning} />

      {/* Minimal Floating 3D Callouts Positioned Outside the Boards */}
      <Html position={[-2.2, 0.85, -1.65]} center distanceFactor={10} pointerEvents="none">
        <div className="px-2.5 py-1 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-md text-[10px] whitespace-nowrap select-none">
          <div className="font-bold text-slate-900 dark:text-white">ESP32-WROOM-32</div>
          {!powerOn ? (
            <div className="text-[9px] text-rose-600 dark:text-rose-400 font-mono font-bold">⚡ NO POWER (5V OFF)</div>
          ) : bootMode ? (
            <div className="text-[9px] text-purple-600 dark:text-purple-400 font-mono font-bold">⬇ BOOTLOADER (กด EN เพื่อรีบูต)</div>
          ) : !wifiOnline ? (
            <div className="text-[9px] text-amber-600 dark:text-amber-400 font-mono font-bold">
              ⚠ WiFi หลุด • LittleFS ({offlineCount} คิว)
            </div>
          ) : (
            <div className="text-[9px] text-emerald-600 dark:text-emerald-400 font-mono">WiFi • IP 192.168.1.105</div>
          )}
        </div>
      </Html>

      <Html position={[2.7, 0.5, 1.9]} center distanceFactor={10} pointerEvents="none">
        <div className="px-2.5 py-1 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-teal-200 dark:border-teal-800 shadow-md text-[10px] whitespace-nowrap select-none">
          <div className="font-bold text-teal-800 dark:text-teal-300">PN532 NFC V3 (I2C)</div>
          <div className="text-[9px] text-slate-500 dark:text-slate-400">คลิกบัตร/บอร์ดเพื่อแตะสแกน</div>
        </div>
      </Html>

      <Html position={[1.35, 0.65, 3.55]} center distanceFactor={10} pointerEvents="none">
        <div className="px-2.5 py-1 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-indigo-200 dark:border-indigo-800 shadow-md text-[10px] whitespace-nowrap select-none">
          <div className="font-bold text-indigo-800 dark:text-indigo-300">ESP32-CAM (OV2640 QR)</div>
          <div className="text-[9px] text-slate-500 dark:text-slate-400">
            {!powerOn ? '⚡ NO POWER' : isCamScanning ? '📸 Flash ON • กำลังถอดรหัส QR...' : 'คลิกกล้อง/มือถือเพื่อสแกน QR'}
          </div>
        </div>
      </Html>

      <OrbitControls
        ref={controlsRef}
        makeDefault
        target={[-0.6, 0.45, 0.9]}
        enableDamping
        dampingFactor={0.08}
        autoRotate={autoRotate}
        autoRotateSpeed={1.2}
        minDistance={3.8}
        maxDistance={19}
        maxPolarAngle={Math.PI / 2 - 0.04}
      />
    </>
  );
}

useGLTF.preload('/models/esp32.glb?v=2');
useGLTF.preload('/models/pn532.glb?v=2');
useGLTF.preload('/models/esp32cam.glb?v=1');

export default function Esp32Lab3D({
  darkMode,
  students = [],
  timeSim,
  qrConfig = DEFAULT_QR_CONFIG,
  isAdmin,
  onRunScan,
  onRunQrScan,
  onSetTimeSim,
  onResetSimDay,
  showToast,
}) {
  const [selectedUid, setSelectedUid] = useState('');
  const [highlightedWire, setHighlightedWire] = useState(null);
  const [isTapping, setIsTapping] = useState(false);
  const [isCamScanning, setIsCamScanning] = useState(false);
  const [camFlashOn, setCamFlashOn] = useState(false);
  const [ledColor, setLedColor] = useState('#475569');
  const [autoRotate, setAutoRotate] = useState(false);
  const [showPins, setShowPins] = useState(true);
  const [powerOn, setPowerOn] = useState(true);
  const [wifiOnline, setWifiOnline] = useState(true);
  const [bootMode, setBootMode] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState([]);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [lastScanResult, setLastScanResult] = useState(null);
  const [logs, setLogs] = useState([
    '⚡ [5V POWER ON] แหล่งจ่ายไฟ 5V 2A พร้อมทำงาน (ESP32 + PN532 + ESP32-CAM)',
    'rst:0x1 (POWERON_RESET), boot:0x13 (SPI_FAST_FLASH_BOOT)',
    'LittleFS mounted (/offline_queue.jsonl: 0 pending)',
    'Found chip PN532 | Firmware ver. 1.6 (I2C: SDA=GPIO21, SCL=GPIO22)',
    'Found OV2640 Camera Sensor (ESP32-CAM QR Decoder + Flash GPIO4 Ready)',
    '✔ WiFi เชื่อมต่อแล้ว IP: 192.168.1.105 (3D Hardware Lab)',
    'ทดสอบ Supabase: HTTP 200 • พร้อมสแกนบัตร NFC และกล้อง QR',
  ]);
  const controlsRef = useRef();
  const logBoxRef = useRef();
  const offlineQueueRef = useRef(offlineQueue);
  useEffect(() => { offlineQueueRef.current = offlineQueue; }, [offlineQueue]);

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
    () => students.find((s) => (s.card_uid || '').toUpperCase() === selectedUid.trim().toUpperCase()) || students[0] || null,
    [students, selectedUid]
  );
  const liveQrPayload = useMemo(
    () => (activeStudent ? buildQrPayload(activeStudent.student_code, qrConfig) : 'NFC_QR:DEMO'),
    [activeStudent?.student_code, qrConfig?.mode, qrConfig?.ttl_sec, qrConfig?.secret]
  );

  const appendLog = (line) => setLogs((prev) => [...prev.slice(-80), line]);

  const flushOfflineQueue = async () => {
    const items = [...offlineQueueRef.current];
    if (!items.length || syncingQueue) return;
    setSyncingQueue(true);
    appendLog(`🔄 [LittleFS] พบข้อมูลค้างซิงค์ ${items.length} รายการ — กำลังส่งขึ้น Supabase...`);
    let okCount = 0;
    const remaining = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      appendLog(`  ➔ [${i + 1}/${items.length}] Sync ${item.type === 'QR' ? `QR ${item.studentCode}` : `UID ${item.uid}`} (สแกนตอน ${item.time})...`);
      const res =
        item.type === 'QR' && onRunQrScan
          ? await onRunQrScan(item.studentCode, item.studentObj)
          : await onRunScan(item.uid);
      if (res) {
        okCount++;
        setLastScanResult(res);
        appendLog(`  ✔ HTTP 200 -> [${res.status}] ${res.full_name || item.uid || item.studentCode}`);
      } else {
        remaining.push(item);
        appendLog(`  ✘ ซิงค์ไม่สำเร็จ เก็บไว้ในคิวต่อ`);
      }
    }
    setOfflineQueue(remaining);
    setSyncingQueue(false);
    if (okCount > 0) {
      showToast(`ซิงค์ข้อมูลจาก LittleFS ขึ้น Supabase สำเร็จ ${okCount}/${items.length} รายการ!`, 'success');
    }
  };

  const runBootSequence = (resetReason = 'POWERON_RESET', isWifiUp = wifiOnline) => {
    setBootMode(false);
    setLedColor('#38bdf8');
    setLogs([
      `rst:0x1 (${resetReason}), boot:0x13 (SPI_FAST_FLASH_BOOT)`,
      `LittleFS mounted (/offline_queue.jsonl: ${offlineQueueRef.current.length} pending)`,
      'Found chip PN532 | Firmware ver. 1.6 (I2C: SDA=GPIO21, SCL=GPIO22)',
      'เชื่อมต่อ WiFi.....',
    ]);
    setTimeout(() => {
      if (isWifiUp) {
        setLogs((prev) => [
          ...prev,
          '✔ WiFi เชื่อมต่อแล้ว IP: 192.168.1.105 (3D Hardware Lab)',
          'ทดสอบ Supabase: HTTP 200 • พร้อมสแกนบัตร NFC',
        ]);
        setLedColor('#475569');
        if (offlineQueueRef.current.length > 0) flushOfflineQueue();
      } else {
        setLogs((prev) => [
          ...prev,
          '⚠ WiFi เชื่อมต่อไม่สำเร็จ (Offline Mode) — สแกนได้และจะเก็บลง LittleFS อัตโนมัติ',
        ]);
        setLedColor('#f59e0b');
      }
    }, 450);
  };

  const handleTogglePower = () => {
    if (powerOn) {
      setPowerOn(false);
      setBootMode(false);
      setIsTapping(false);
      setLedColor('#475569');
      appendLog('⚡ [POWER OFF] ตัดแหล่งจ่ายไฟ 5V — บอร์ด ESP32 และ PN532 ปิดการทำงาน');
      showToast('ปิดแหล่งจ่ายไฟ 5V แล้ว (LED ทุกดวงดับ)', 'info', 2500);
    } else {
      setPowerOn(true);
      showToast('เปิดแหล่งจ่ายไฟ 5V แล้ว — ESP32 กำลังบูต...', 'success', 2500);
      runBootSequence('POWERON_RESET', wifiOnline);
    }
  };

  const handleResetBoard = () => {
    if (!powerOn) {
      showToast('ไม่สามารถกด EN (Reset) ได้ — กรุณาเปิดแหล่งจ่ายไฟ 5V ก่อน', 'warning');
      return;
    }
    showToast('กดปุ่ม EN (Reset) — รีบูต ESP32 แล้ว', 'info', 2200);
    runBootSequence('EXT_RESET', wifiOnline);
  };

  const handlePressBoot = () => {
    if (!powerOn) {
      showToast('ไม่สามารถเข้าโหมด BOOT ได้ — กรุณาเปิดแหล่งจ่ายไฟ 5V ก่อน', 'warning');
      return;
    }
    if (!bootMode) {
      setBootMode(true);
      setLedColor('#a855f7');
      appendLog('----------------------------------------');
      appendLog('rst:0x1 (POWERON_RESET), boot:0x3 (DOWNLOAD_BOOT(UART0/UART1))');
      appendLog('waiting for download — หยุดสแกน NFC ชั่วคราว (กดปุ่ม EN เพื่อรีบูตกลับโหมดปกติ)');
      showToast('เข้าสู่โหมด BOOT (Flash Mode) — กดปุ่ม EN (Reset) เพื่อกลับโหมดปกติ', 'warning', 3500);
    } else {
      showToast('ออกจากโหมด BOOT — กำลังรีบูต ESP32...', 'info', 2200);
      runBootSequence('SW_CPU_RESET', wifiOnline);
    }
  };

  const handleToggleWifi = () => {
    const next = !wifiOnline;
    setWifiOnline(next);
    if (!powerOn) {
      appendLog(next ? '📶 ตั้งค่า WiFi จำลอง: ปกติ (รอเปิดไฟ 5V)' : '📵 ตั้งค่า WiFi จำลอง: ตัดสัญญาณ (รอเปิดไฟ 5V)');
      return;
    }
    if (!next) {
      appendLog('----------------------------------------');
      appendLog('⚠ [WiFi LOST] สัญญาณ WiFi ขาดหาย! สลับเข้าสู่โหมด LittleFS Offline Queue');
      showToast('จำลอง Wi-Fi หลุด — แตะบัตรได้เลย ระบบจะเก็บลง LittleFS รอซิงค์!', 'warning', 3500);
    } else {
      appendLog('----------------------------------------');
      appendLog('✔ [WiFi RESTORED] เชื่อมต่อ WiFi สำเร็จ IP: 192.168.1.105');
      showToast('Wi-Fi กลับมาปกติแล้ว!', 'success', 2500);
      if (!bootMode && offlineQueueRef.current.length > 0) {
        setTimeout(() => flushOfflineQueue(), 350);
      }
    }
  };

  const handleRandomCard = () => {
    const h = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0').toUpperCase();
    const uid = `${h()} ${h()} ${h()} ${h()}`;
    setSelectedUid(uid);
    showToast(`สุ่มบัตรแปลกปลอม: ${uid} กดแตะบัตรเพื่อทดสอบ`, 'info', 2500);
  };

  const handleTapCard = async () => {
    if (!powerOn) {
      appendLog('⚡ ไม่ตอบสนอง: แหล่งจ่ายไฟ 5V ปิดอยู่');
      return showToast('บอร์ดไม่มีไฟเลี้ยง! กรุณาเปิดสวิตช์ 5V Power Supply ก่อน', 'warning');
    }
    if (bootMode) {
      appendLog('⬇ ไม่ตอบสนอง: ESP32 อยู่ในโหมด DOWNLOAD_BOOT (กด EN เพื่อรีบูต)');
      return showToast('ESP32 อยู่ในโหมด BOOT (Flash) — กดปุ่ม EN (Reset) เพื่อกลับโหมดสแกน', 'warning');
    }
    const uid = selectedUid.trim().toUpperCase();
    if (!uid) {
      return showToast('กรุณาเลือกนักเรียนหรือพิมพ์รหัส UID บัตร NFC ก่อนแตะ', 'warning');
    }
    if (isTapping) return;

    setIsTapping(true);
    setLedColor(wifiOnline ? '#14b8a6' : '#f59e0b');
    appendLog('----------------------------------------');
    appendLog(`UID: ${uid}`);

    // Wi-Fi Offline Simulation: store in LittleFS queue instead of hitting Supabase!
    if (!wifiOnline) {
      const timeStr = new Date().toLocaleTimeString('th-TH', { hour12: false });
      const stu = students.find((s) => (s.card_uid || '').toUpperCase() === uid);
      const entry = { id: Date.now() + Math.random(), uid, time: timeStr, name: stu?.full_name || 'บัตรไม่ระบุชื่อ' };
      setOfflineQueue((prev) => [...prev, entry]);
      appendLog('I2C SDA/SCL ➔ ESP32 (WiFi OFFLINE!)');
      appendLog(`💾 [LittleFS] เขียนลง /offline_queue.jsonl: {"uid":"${uid}","at":"${timeStr}"}`);
      setLastScanResult({
        status: 'offline_queued',
        full_name: stu?.full_name || uid,
        message: `Wi-Fi หลุด — เก็บลง LittleFS รอซิงค์อัตโนมัติ (${offlineQueueRef.current.length + 1} รายการ)`,
      });
      showToast(`Wi-Fi หลุด: บันทึก ${stu?.full_name || uid} ลง LittleFS รอซิงค์แล้ว`, 'warning', 3200);
      setTimeout(() => setIsTapping(false), 700);
      setTimeout(() => setLedColor('#f59e0b'), 1800);
      return;
    }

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

  const handleCamScanQr = async () => {
    if (!powerOn) {
      appendLog('⚡ [ESP32-CAM] ไม่ตอบสนอง: แหล่งจ่ายไฟ 5V ปิดอยู่');
      return showToast('ESP32-CAM ไม่มีไฟเลี้ยง! กรุณาเปิดสวิตช์ 5V Power Bank ก่อน', 'warning');
    }
    if (!activeStudent) {
      return showToast('กรุณาเลือกนักเรียนก่อนจำลองสแกน QR ผ่าน ESP32-CAM', 'warning');
    }
    if (isCamScanning) return;

    setIsCamScanning(true);
    setCamFlashOn(true);
    setTimeout(() => setCamFlashOn(false), 450);

    const payload = buildQrPayload(activeStudent.student_code, qrConfig);
    appendLog('----------------------------------------');
    appendLog('[ESP32-CAM] GPIO4 Flash LED ON ➔ OV2640 Capture 320x240 Grayscale');
    appendLog(`[ESP32-CAM] Quirc Decoded QR: ${payload}`);

    const parsed = parseAndVerifyQrPayload(payload, qrConfig);
    if (!parsed.ok) {
      appendLog(`[ESP32-CAM] ⛔ ${parsed.message}`);
      showToast(parsed.message, 'error');
      setTimeout(() => setIsCamScanning(false), 650);
      return;
    }

    if (!wifiOnline) {
      const timeStr = new Date().toLocaleTimeString('th-TH', { hour12: false });
      const entry = {
        id: Date.now() + Math.random(),
        type: 'QR',
        studentCode: activeStudent.student_code,
        studentObj: activeStudent,
        uid: `QR-${activeStudent.student_code}`,
        time: timeStr,
        name: activeStudent.full_name,
      };
      setOfflineQueue((prev) => [...prev, entry]);
      appendLog('⚠ [ESP32-CAM] WiFi OFFLINE ➔ บันทึก QR ลง LittleFS / microSD รอซิงค์');
      setLastScanResult({
        status: 'offline_queued',
        full_name: activeStudent.full_name,
        message: `ESP32-CAM เก็บ QR ลงคิว Offline รอซิงค์อัตโนมัติ (${offlineQueueRef.current.length + 1} รายการ)`,
      });
      showToast(`Wi-Fi หลุด: ESP32-CAM เก็บ QR ของ ${activeStudent.full_name} ลงคิวรอซิงค์แล้ว`, 'warning', 3200);
      setTimeout(() => setIsCamScanning(false), 750);
      return;
    }

    appendLog('[ESP32-CAM] POST /rest/v1/rpc/record_qr_scan');
    const data = onRunQrScan ? await onRunQrScan(activeStudent.student_code, activeStudent) : null;
    setLastScanResult(data);
    if (data) {
      appendLog(`HTTP 200 -> [${data.status}] ${data.message || ''}`);
    } else {
      appendLog('HTTP ERR -> ESP32-CAM ส่งข้อมูลไม่สำเร็จ');
    }
    setTimeout(() => setIsCamScanning(false), 750);
  };

  const handleResetView = () => {
    if (!controlsRef.current) return;
    controlsRef.current.object.position.set(5.6, 6.2, 8.8);
    controlsRef.current.target.set(-0.6, 0.45, 0.9);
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

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleTogglePower}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 cursor-pointer ${
                powerOn
                  ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                  : 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              ไฟ 5V: {powerOn ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={handleToggleWifi}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 cursor-pointer ${
                wifiOnline
                  ? 'bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800 hover:bg-sky-100'
                  : 'bg-amber-500 text-white border-amber-500 hover:bg-amber-600'
              }`}
            >
              {wifiOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {wifiOnline ? 'Wi-Fi ปกติ' : 'จำลอง Wi-Fi หลุด'}
            </button>
            <button
              type="button"
              onClick={handleResetBoard}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5 text-amber-500" />
              EN (Reset)
            </button>
            <button
              type="button"
              onClick={handlePressBoot}
              className={`px-3 py-2 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 cursor-pointer ${
                bootMode && powerOn
                  ? 'bg-purple-600 text-white border-purple-600'
                  : 'bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              BOOT {bootMode && powerOn ? '(ON)' : ''}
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
              <Canvas shadows camera={{ position: [5.6, 6.2, 8.8], fov: 36 }}>
                <HardwareScene
                  darkMode={darkMode}
                  highlightedWire={highlightedWire}
                  isTapping={isTapping}
                  isCamScanning={isCamScanning}
                  camFlashOn={camFlashOn}
                  ledStatusColor={ledColor}
                  powerOn={powerOn}
                  wifiOnline={wifiOnline}
                  bootMode={bootMode}
                  offlineCount={offlineQueue.length}
                  student={activeStudent}
                  uid={selectedUid}
                  qrPayload={liveQrPayload}
                  onTap={handleTapCard}
                  onScanQr={handleCamScanQr}
                  onTogglePower={handleTogglePower}
                  onPressEn={handleResetBoard}
                  onPressBoot={handlePressBoot}
                  controlsRef={controlsRef}
                  autoRotate={autoRotate}
                  showPins={showPins}
                />
              </Canvas>

              {/* Top-left Status Chip */}
              <div className="pointer-events-none absolute top-3 left-3 px-3 py-1.5 rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-xs border border-slate-200 dark:border-slate-700 shadow-xs text-[11px] flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-teal-600" />
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {!powerOn
                    ? '⚡ แหล่งจ่ายไฟ 5V ปิดอยู่ — คลิกสวิตช์บน Power Bank เพื่อเปิด'
                    : bootMode
                    ? '⬇ โหมด BOOTLOADER (IO0) — คลิกปุ่ม EN บนบอร์ดเพื่อรีบูต'
                    : !wifiOnline
                    ? `⚠ Wi-Fi หลุด — แตะบัตรจะเก็บลง LittleFS (${offlineQueue.length} รายการรอซิงค์)`
                    : highlightedWire
                    ? WIRES.find((w) => w.id === highlightedWire)?.role
                    : isTapping
                    ? 'กำลังส่งสัญญาณ I2C (SDA/SCL)...'
                    : 'คลิกสวิตช์ 5V, ปุ่ม EN/BOOT หรือบัตร 3D เพื่อทดสอบจริง'}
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

            {/* Interactive 6-Wire Pinout Legend (I2C NFC + ESP32-CAM 5V) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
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

                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={selectedUid}
                    onChange={(e) => setSelectedUid(e.target.value.toUpperCase())}
                    placeholder="พิมพ์ UID เช่น 32 ED 71 6C"
                    className="flex-1 min-w-[130px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono uppercase text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-teal-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleTapCard}
                    disabled={isTapping}
                    className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-bold shadow-sm transition flex items-center gap-1.5 cursor-pointer flex-none"
                  >
                    <Radio className={`w-4 h-4 ${isTapping ? 'animate-ping' : ''}`} />
                    {isTapping ? 'กำลังแตะ...' : 'แตะ NFC'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCamScanQr}
                    disabled={isCamScanning}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold shadow-sm transition flex items-center gap-1.5 cursor-pointer flex-none"
                  >
                    <Camera className={`w-4 h-4 ${isCamScanning ? 'animate-pulse' : ''}`} />
                    {isCamScanning ? 'Flash ON...' : 'สแกน QR (CAM)'}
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

              {/* LittleFS Offline Queue Status Banner (shows when Wi-Fi is out or queue has pending scans) */}
              {(!wifiOnline || offlineQueue.length > 0) && (
                <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <HardDrive className="w-4 h-4" />
                      LittleFS Offline Queue ({offlineQueue.length} รายการรอซิงค์)
                    </span>
                    <div className="flex items-center gap-1.5">
                      {wifiOnline && offlineQueue.length > 0 && (
                        <button
                          type="button"
                          disabled={syncingQueue}
                          onClick={flushOfflineQueue}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] cursor-pointer"
                        >
                          {syncingQueue ? 'กำลังซิงค์...' : 'ซิงค์ขึ้น Supabase'}
                        </button>
                      )}
                      {offlineQueue.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setOfflineQueue([])}
                          className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 text-rose-600 border border-rose-200 dark:border-rose-800 font-semibold text-[10px] cursor-pointer"
                        >
                          ล้างคิว
                        </button>
                      )}
                    </div>
                  </div>
                  {offlineQueue.length === 0 ? (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      Wi-Fi กำลังหลุด — ลองกดแตะบัตร NFC ข้อมูลจะถูกบันทึกไว้ในหน่วยความจำ LittleFS แล้วส่งขึ้น Supabase อัตโนมัติเมื่อเปิด Wi-Fi กลับคืน
                    </p>
                  ) : (
                    <div className="space-y-1 max-h-24 overflow-y-auto custom-scroll">
                      {offlineQueue.map((item, idx) => (
                        <div key={item.id} className="px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-900/70 flex items-center justify-between text-[11px]">
                          <span className="font-semibold truncate">{idx + 1}. {item.name} (<span className="font-mono">{item.uid}</span>)</span>
                          <span className="font-mono text-[10px] text-amber-700 dark:text-amber-400">{item.time}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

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
