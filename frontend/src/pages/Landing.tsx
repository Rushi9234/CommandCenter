import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  motion,
  AnimatePresence,
  useInView,
  useMotionValue,
  useTransform,
  animate,
} from 'framer-motion';
import { useAuth } from '../hooks/useAuth';
import '../styles/landing.css';

const CF_CDN = 'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/';

const ASSETS = {
  heroDesktop: '/landing/heroDesktop.png',
  mobilePreview: '/landing/mobilePreview.png',
  sosDesktop: '/landing/sosDesktop.png',
  teamsDesktop: '/landing/teamsDesktop.png',
  goalsDesktop: '/landing/goalsDesktop.png',
  demoVideo: '/landing/demo.mp4',
  demoPoster: '/landing/demo-poster.jpg',
};

const TOUR_TABS = [
  {
    id: 'sos',
    label: 'SOS Hub',
    eyebrow: 'AI-assisted unblocking',
    titleDark: 'Spot blockers.',
    titleMuted: 'Resolve faster.',
    description:
      'Click any blocker to inspect the live team thread, severity tags, timeline, and Groq Llama 3.3 AI Advice side-by-side — turning stuck sprints into solved milestones.',
    image: ASSETS.sosDesktop,
    urlLabel: 'app.commandcenter.dev/sos',
    stats: [
      { label: 'Teams', value: '6' },
      { label: 'Open', value: '2' },
      { label: 'Solved', value: '2' },
    ],
    bullets: [
      'Live Discussion, AI Auto-Resolver & AI Advice tabs',
      'Side-by-side comparison mode for rapid triage',
      'One-click Resolve flow with full audit timeline',
    ],
  },
  {
    id: 'teams',
    label: 'Team Hub',
    eyebrow: '6 active teams & classrooms',
    titleDark: 'Every squad.',
    titleMuted: 'Calm alignment.',
    description:
      'Organize Core Platform, Design Systems, Mobile Experience, and cohort classrooms with private RBAC isolation, analytics hubs, and assigned work lists.',
    image: ASSETS.teamsDesktop,
    urlLabel: 'app.commandcenter.dev/teams',
    stats: [
      { label: 'Teams', value: '6' },
      { label: 'Members', value: '93' },
      { label: 'Projects', value: '6' },
    ],
    bullets: [
      'Instant team search filter and hierarchy support',
      'Direct Team Analytics Hub launcher per squad',
      'Role-scoped tasks and member invite controls',
    ],
  },
  {
    id: 'goals',
    label: 'Strategic Goals',
    eyebrow: 'Evidence-backed outcomes',
    titleDark: 'Connect tasks.',
    titleMuted: 'Prove impact.',
    description:
      'Roll everyday progress up across Company, Department, Project, and Milestone goals with transparent completion percentages and attached proof.',
    image: ASSETS.goalsDesktop,
    urlLabel: 'app.commandcenter.dev/goals',
    stats: [
      { label: 'Goals', value: '5' },
      { label: 'Company', value: '2' },
      { label: 'Avg Done', value: '90%' },
    ],
    bullets: [
      'Filter seamlessly across all 4 objective tiers',
      'Evidence review drawer and milestone timeline',
      'Live progress tracking without micromanagement',
    ],
  },
];

const COPILOT_PROMPTS = [
  {
    label: 'What needs my attention?',
    reply:
      '1 high-severity blocker in Core Platform (Neon pool spikes) is verified on staging and ready to resolve. 6 assigned tasks are currently in progress.',
  },
  {
    label: 'Summarize team velocity',
    reply:
      'Daily Pulse hit 92% completion across 93 members. AI Mentorship Lab has 62 active tasks (1 needs attention); Product Cohort 2026 is fully on track.',
  },
  {
    label: 'Draft Friday standup',
    reply:
      'Shipped OAuth PKCE hardening & RBAC isolation (96% goal progress). Next: deploy bounded export queue and polish mobile streak spring physics.',
  },
];

const PULSE_BARS = [
  { day: 'M', h: 68 },
  { day: 'T', h: 84 },
  { day: 'W', h: 78 },
  { day: 'T', h: 92 },
  { day: 'F', h: 96 },
  { day: 'S', h: 52 },
  { day: 'S', h: 62 },
];

const VELOCITY_BARS = [
  { label: 'Core', pct: 38, color: '#3a1f8c' },
  { label: 'Design', pct: 25, color: '#7c5ce0' },
  { label: 'AI Lab', pct: 33, color: '#5b3bd1' },
  { label: 'Mobile', pct: 22, color: '#22C55E' },
  { label: 'SRE', pct: 18, color: '#F59E0B' },
  { label: 'Cohort', pct: 30, color: '#EC4899' },
];

const FAQ_ITEMS: Array<[string, string]> = [
  ['Does CommandCenter monitor my screen?', 'No. There is no screenshot capture, mouse-jiggle tracking or idle timer.'],
  ['What powers the AI Copilot?', 'Groq Llama 3.3. It summarizes your teams, tasks and blockers.'],
  ['How is sign-in protected?', 'A 6-digit email OTP or Google OAuth 2.0 with PKCE, plus team-private read isolation.'],
  ['Can I use it for classrooms?', 'Yes. Team Hub organizes cohort classrooms alongside product teams.'],
  ['Does it work on a phone?', 'Yes. Your overview, tasks, teams and AI Copilot fit a mobile screen.'],
];

const SPRING_REVEAL = {
  type: 'tween' as const,
  duration: 1.1,
  ease: [0.2, 0.8, 0.15, 1] as [number, number, number, number],
};

const SPRING_SNAPPY = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 22,
};

const keyable = (label: string) => ({
  role: 'button' as const,
  tabIndex: 0,
  'aria-label': label,
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.currentTarget.click();
    }
  },
});

const CheckIcon = ({ color = '#FFFFFF', size = 15 }: { color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

const SparkleIcon = ({ color = '#7c5ce0', size = 18 }: { color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true">
    <path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2L12 2z" />
  </svg>
);

const ShieldIcon = ({ color = '#22C55E', size = 18 }: { color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="M9 12l2 2 4-4" />
  </svg>
);

const PulseIcon = ({ color = '#3a1f8c', size = 18 }: { color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M22 12h-4l-3 7-6-14-3 7H2" />
  </svg>
);

const TargetIcon = ({ color = '#7c5ce0', size = 18 }: { color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.5" fill={color} />
  </svg>
);

const UsersIcon = ({ color = '#5b3bd1', size = 18 }: { color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
);

const BoltIcon = ({ color = '#FF8A3D', size = 18 }: { color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true">
    <path d="M13 2L4.5 13H11l-1 9 8.5-11H12l1-9z" />
  </svg>
);

const ExpandIcon = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
  </svg>
);

function AnimatedCounter({
  target = 92,
  suffix = '%',
  replayKey = 0,
}: {
  target?: number;
  suffix?: string;
  replayKey?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const isInView = useInView(ref, { once: true, amount: 0.4 });
  const count = useMotionValue(0);
  const rounded = useTransform(count, (latest) => Math.round(latest));
  const [displayVal, setDisplayVal] = useState(0);
  const [popped, setPopped] = useState(false);

  useEffect(() => rounded.on('change', (v) => setDisplayVal(v)), [rounded]);

  useEffect(() => {
    if (!isInView && replayKey === 0) return;
    setPopped(false);
    count.set(0);
    const controls = animate(count, target, {
      duration: 1.45,
      ease: [0.22, 1, 0.36, 1],
      onComplete: () => setPopped(true),
    });
    return () => controls.stop();
  }, [isInView, target, replayKey, count]);

  const replay = () => {
    setPopped(false);
    count.set(0);
    animate(count, target, {
      duration: 1.1,
      ease: [0.22, 1, 0.36, 1],
      onComplete: () => setPopped(true),
    });
  };

  return (
    <motion.div
      ref={ref}
      onClick={replay}
      {...keyable(`${target}${suffix}, replay counter`)}
      title="Click to replay counter"
      animate={popped ? { scale: [1, 1.055, 1] } : { scale: 1 }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
      className="cursor-pointer select-none inline-flex items-baseline justify-center"
    >
      <span
        className="counter-gradient font-extrabold tracking-[-0.055em] leading-none"
        style={{ fontSize: 'clamp(4.2rem, 6.8vw, 6.1rem)' }}
      >
        {displayVal}
        {suffix}
      </span>
    </motion.div>
  );
}

function FloatingHeroPill({
  children,
  className,
  delay = 0,
  duration = 4.6,
  yOffset = 10,
  rotate = 0,
}: {
  children: React.ReactNode;
  className: string;
  delay?: number;
  duration?: number;
  yOffset?: number;
  rotate?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.85, y: 18, rotate }}
      animate={{
        opacity: 1,
        scale: 1,
        y: [0, -yOffset, 0],
        rotate: [rotate, rotate + (rotate >= 0 ? 2 : -2), rotate],
      }}
      transition={{
        opacity: { duration: 0.6, delay },
        scale: { ...SPRING_REVEAL, delay },
        y: { repeat: Infinity, repeatType: 'mirror', duration, ease: 'easeInOut', delay },
        rotate: { repeat: Infinity, repeatType: 'mirror', duration: duration * 1.15, ease: 'easeInOut', delay },
      }}
      whileHover={{ scale: 1.12, y: -4 }}
      className={`absolute hidden md:flex items-center justify-center rounded-2xl bg-white/95 border border-[#EAE8F0] soft-pill-shadow backdrop-blur-sm z-10 ${className}`}
    >
      {children}
    </motion.div>
  );
}

function BrowserMockup({
  src,
  alt,
  urlLabel,
  onZoom,
  className = '',
}: {
  src: string;
  alt: string;
  urlLabel: string;
  onZoom?: () => void;
  className?: string;
}) {
  return (
    <div
      onClick={onZoom}
      {...(onZoom ? keyable(`Zoom screenshot: ${urlLabel}`) : {})}
      className={`group rounded-[20px] bg-white border border-[#E6E2EE] overflow-hidden browser-frame-shadow ${
        onZoom ? 'cursor-zoom-in' : ''
      } ${className}`}
    >
      <div className="flex items-center gap-3 px-4 py-2.5 bg-[#F8F7FA] border-b border-[#EAE8F0]">
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="w-2.5 h-2.5 rounded-full bg-[#FF5F57]/85" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#FEBC2E]/85" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#28C840]/85" />
        </div>
        <div className="flex-1 max-w-[320px] mx-auto rounded-full bg-white border border-[#EAE8F0] px-3 py-1 text-[11px] font-medium text-[#6a6079] text-center truncate">
          {urlLabel}
        </div>
        {onZoom ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6a6079] group-hover:text-[#5b3bd1] transition-colors shrink-0">
            <ExpandIcon size={12} />
            <span className="hidden sm:inline">Zoom</span>
          </span>
        ) : (
          <div className="w-10 shrink-0" />
        )}
      </div>
      <div className="relative bg-[#F8FAFC]">
        <img src={src} alt={alt} className="w-full h-auto block select-none" loading="eager" />
      </div>
    </div>
  );
}

type LegalDocId = 'privacy' | 'terms' | 'refund' | 'cookies' | 'deletion';

const LEGAL_DOCS: Record<LegalDocId, { title: string; linkTo?: { to: string; label: string }; sections: Array<{ h: string; p: string }> }> = {
  privacy: {
    title: 'Privacy Policy',
    linkTo: { to: '/privacy', label: 'Open full Privacy Policy page →' },
    sections: [
      { h: 'Data Ownership & Visibility', p: 'CommandCenter enforces server-side RBAC across Private, Team, and Classroom Coordinator scopes. Personal daily logs stay private to your account.' },
      { h: 'What we process', p: 'Account credentials (email, name, optional Google/Microsoft OAuth profile), work-logs, tasks, goals, evidence, and team chat messages.' },
      { h: 'AI & Data Governance', p: 'Optional AI summaries use Groq (Llama 3.3). You can export your data or delete your account anytime from Profile settings or by contacting commandcenter.study@gmail.com.' },
    ],
  },
  terms: {
    title: 'Terms & Conditions',
    linkTo: { to: '/terms', label: 'Open full Terms of Service page →' },
    sections: [
      { h: 'Workspace Accounts', p: 'Keep your sign-in credentials and OTP codes secure. Team leaders and coordinators are responsible for member permissions within their workspaces.' },
      { h: 'Your Content & Conduct', p: 'You retain ownership of all logs, evidence, and project work you post. Do not access unauthorized workspaces or disrupt the service.' },
      { h: 'AI Assistance', p: 'AI Copilot summaries and SOS suggestions are advisory helpers — verify critical decisions with your team before acting.' },
    ],
  },
  refund: {
    title: 'Workspace Access',
    sections: [
      { h: 'Free Academic & Team Workspaces', p: 'CommandCenter core workspaces, cohorts, Daily Pulse, Projects, Goals, and SOS Hub are provided free for student cohorts and engineering teams.' },
      { h: 'Support', p: 'Questions about institutional deployments or workspace quotas can be sent to commandcenter.study@gmail.com.' },
    ],
  },
  cookies: {
    title: 'Session & Cookie Policy',
    sections: [
      { h: 'Essential Auth Cookies', p: 'CommandCenter uses short-lived JWT access tokens and rotating httpOnly refresh cookies with CSRF tokens strictly for authentication and session security.' },
      { h: 'UI Preferences', p: 'Theme and perspective preferences are stored locally in your browser. Zero third-party advertising trackers are used.' },
    ],
  },
  deletion: {
    title: 'Delete My Data',
    sections: [
      { h: 'Self-Service Account Deletion', p: 'Signed-in users can export all personal workspace data (GDPR export) or permanently delete their account directly inside Profile → Privacy & Data Governance.' },
      { h: 'Email Request', p: 'You may also email commandcenter.study@gmail.com from your registered address with subject "Delete my data" and we will process erasure promptly.' },
    ],
  },
};

export default function Landing() {
  const { isAuthenticated } = useAuth();

  const rootRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const beeCanvasRef = useRef<HTMLCanvasElement>(null);

  const [loaded, setLoaded] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [onDark, setOnDark] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [activeNav, setActiveNav] = useState('');
  const [videoPlaying, setVideoPlaying] = useState(false);

  const [replayKey, setReplayKey] = useState(0);
  const [rightHovered, setRightHovered] = useState(false);
  const [mobileFocus, setMobileFocus] = useState<'pulse' | 'ai' | 'sos'>('ai');
  const [activeTab, setActiveTab] = useState('sos');
  const [tourPaused, setTourPaused] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);
  const [copilotIdx, setCopilotIdx] = useState(0);
  const [legalModal, setLegalModal] = useState<LegalDocId | null>(null);

  const currentTab = TOUR_TABS.find((t) => t.id === activeTab) || TOUR_TABS[0];

  // Trigger initial headline mask animation on mount
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setLoaded(true));
    return () => window.cancelAnimationFrame(raf);
  }, []);

  // Scroll wayfinding, progress bar, parallax flowers, and dark-section header theme
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;

    const handleScrollAndParallax = () => {
      const root = rootRef.current;
      const vh = window.innerHeight || 1;
      const max = document.documentElement.scrollHeight - vh;

      if (progressRef.current) {
        const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
        progressRef.current.style.transform = `scaleX(${ratio})`;
      }

      setScrolled(window.scrollY > 24);
      setShowTop(window.scrollY > vh * 0.8);

      let current = '';
      ['hero-preview', 'bento', 'tour', 'features'].forEach((id) => {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top < vh * 0.5) current = id;
      });
      const cta = document.getElementById('cta');
      if (cta && cta.getBoundingClientRect().top < vh * 0.5) current = '';
      setActiveNav(current);

      const tour = document.getElementById('tour');
      let dark = false;
      if (tour) {
        const r = tour.getBoundingClientRect();
        dark = r.top <= vh * 0.06 && r.bottom > vh * 0.06;
      }
      setOnDark(dark);

      if (!still && root) {
        root.querySelectorAll<HTMLElement>('[data-speed]').forEach((el) => {
          const sec = el.closest('section');
          if (!sec) return;
          const p = -sec.getBoundingClientRect().top / vh;
          const speed = Number(el.dataset.speed || 0);
          const rot = Number(el.dataset.rot || 0);
          el.style.translate = `0 ${p * speed * vh}px`;
          el.style.rotate = `${p * rot}deg`;
        });
      }
    };

    handleScrollAndParallax();
    window.addEventListener('scroll', handleScrollAndParallax, { passive: true });
    window.addEventListener('resize', handleScrollAndParallax);
    return () => {
      window.removeEventListener('scroll', handleScrollAndParallax);
      window.removeEventListener('resize', handleScrollAndParallax);
    };
  }, [replayKey]);

  // Optional 3D WebGL bumblebee flight driven by scroll (non-blocking, gracefully degrades offline/jsdom)
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    const canvas = beeCanvasRef.current;
    if (still || !canvas || typeof window === 'undefined') return;
    // Skip WebGL setup inside test environments without WebGL context
    if (navigator.userAgent?.includes('jsdom')) return;

    let disposed = false;
    let animId = 0;
    let renderer: any = null;
    let onResize: (() => void) | null = null;
    let onPointerMove: ((e: PointerEvent) => void) | null = null;

    (async () => {
      try {
        const threeUrl = 'https://esm.sh/three@0.160.0';
        const gltfUrl = 'https://esm.sh/three@0.160.0/examples/jsm/loaders/GLTFLoader.js';
        const envUrl = 'https://esm.sh/three@0.160.0/examples/jsm/environments/RoomEnvironment.js';

        const [THREE, { GLTFLoader }, { RoomEnvironment }] = await Promise.all([
          import(/* @vite-ignore */ threeUrl),
          import(/* @vite-ignore */ gltfUrl),
          import(/* @vite-ignore */ envUrl),
        ]);
        if (disposed || !beeCanvasRef.current) return;

        renderer = new THREE.WebGLRenderer({ canvas: beeCanvasRef.current, antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.15;

        const scene = new THREE.Scene();
        scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

        const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
        camera.position.z = 10;

        onResize = () => {
          if (!renderer) return;
          renderer.setSize(window.innerWidth, window.innerHeight, false);
          camera.aspect = window.innerWidth / (window.innerHeight || 1);
          camera.updateProjectionMatrix();
        };
        onResize();
        window.addEventListener('resize', onResize);

        scene.add(new THREE.HemisphereLight(0xf2eeff, 0x7a62c9, 1.3));
        const d1 = new THREE.DirectionalLight(0xfff1d6, 2.6);
        d1.position.set(3, 5, 6);
        scene.add(d1);
        const d2 = new THREE.DirectionalLight(0xc8b8ff, 2.2);
        d2.position.set(-5, 2, -4);
        scene.add(d2);

        const flight = new THREE.Group();
        const beeRoot = new THREE.Group();
        const holder = new THREE.Group();
        scene.add(flight);
        flight.add(beeRoot);
        beeRoot.add(holder);

        const wc = document.createElement('canvas');
        wc.width = 1024;
        wc.height = 576;
        const wingTex = new THREE.CanvasTexture(wc);
        wingTex.colorSpace = THREE.SRGBColorSpace;
        const wingImg = new Image();
        wingImg.crossOrigin = 'anonymous';
        const flaps: any[] = [];

        wingImg.onload = () => {
          if (disposed) return;
          const g = wc.getContext('2d');
          if (!g) return;
          g.drawImage(wingImg, 0, 0, 1024, 576);
          const d = g.getImageData(0, 0, 1024, 576);
          const a = d.data;
          for (let i = 0; i < a.length; i += 4) {
            const l = (a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11) / 255;
            a[i + 3] = Math.min(1, Math.max(0, (l - 0.035) * 4.2)) * 255;
            a[i] = Math.min(255, a[i] * 1.5 + 30);
            a[i + 1] = Math.min(255, a[i + 1] * 1.5 + 30);
            a[i + 2] = Math.min(255, a[i + 2] * 1.5 + 40);
          }
          g.putImageData(d, 0, 0);
          wingTex.needsUpdate = true;
          flaps.forEach((f) => {
            f.visible = true;
          });
        };
        wingImg.src = `${CF_CDN}hf_20261017_132814_3a56ac14-47d8-4e49-a163-94234dea5639.png`;

        const wingGeometry = (span: number) => {
          const g = new THREE.PlaneGeometry(span, (span * 9) / 16);
          g.translate(span / 2 - span * 0.03, 0, 0);
          g.rotateX(-Math.PI / 2);
          g.rotateY(-Math.PI / 2);
          return g;
        };

        const buildSide = (anchor: any, mirror: number) => {
          const side = new THREE.Group();
          side.position.copy(anchor);
          side.scale.z = mirror;
          [
            { span: 0.72, sweep: -0.42, phase: 0, lift: 0.02 },
            { span: 0.52, sweep: -0.95, phase: -0.5, lift: -0.01 },
          ].forEach((w) => {
            const sweep = new THREE.Group();
            sweep.rotation.y = w.sweep;
            sweep.position.y = w.lift;
            const geo = wingGeometry(w.span);
            [
              [0, 0.95],
              [0.55, 0.28],
              [-0.55, 0.28],
            ].forEach(([off, opacity]) => {
              const flap = new THREE.Group();
              flap.add(
                new THREE.Mesh(
                  geo,
                  new THREE.MeshBasicMaterial({
                    map: wingTex,
                    transparent: true,
                    opacity,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                  })
                )
              );
              flap.userData.phase = w.phase + off;
              flap.visible = false;
              flaps.push(flap);
              sweep.add(flap);
            });
            side.add(sweep);
          });
          beeRoot.add(side);
        };

        let ready = false;
        new GLTFLoader().load(
          `${CF_CDN}hf_20261017_132918_e8364d8f-7df2-4788-a725-dec28ec19af8.glb`,
          (gltf: any) => {
            if (disposed) return;
            const model = gltf.scene;
            model.traverse((o: any) => {
              if (o.isMesh) {
                o.frustumCulled = false;
                o.material.envMapIntensity = 0.7;
              }
            });
            holder.add(model);
            model.rotation.set(0, Math.PI / 2, 0);
            let box = new THREE.Box3().setFromObject(holder);
            const size = box.getSize(new THREE.Vector3());
            model.scale.multiplyScalar(1 / Math.max(size.x, size.y, size.z));
            box = new THREE.Box3().setFromObject(holder);
            model.position.sub(box.getCenter(new THREE.Vector3()));
            box = new THREE.Box3().setFromObject(holder);
            const anchor = new THREE.Vector3(
              box.min.x + (box.max.x - box.min.x) * 0.66,
              box.max.y * 0.86,
              (box.max.z - box.min.z) * 0.05
            );
            buildSide(anchor, 1);
            buildSide(anchor, -1);
            if (wingImg.complete && wingImg.naturalWidth) {
              flaps.forEach((f) => {
                f.visible = true;
              });
            }
            ready = true;
            beeCanvasRef.current?.classList.add('ready');
          },
          undefined,
          () => {
            // Non-fatal fallback if CDN model unavailable
          }
        );

        const K = (x: number, y: number, s: number, yaw: number, pitch: number, roll: number) => ({
          x,
          y,
          s,
          yaw,
          pitch,
          roll,
        });
        const DESKTOP = [
          K(-0.66, 0.6, 0.55, 150, 6, -4),
          K(0.84, 0.46, 0.7, 40, -6, -8),
          K(-0.88, -0.3, 0.6, 125, 10, 6),
          K(0.88, -0.55, 0.6, 40, -6, -8),
          K(-0.9, 0.02, 0.55, 160, 8, 4),
          K(0.84, -0.06, 0.65, 105, 4, 0),
        ];
        const MOBILE = [
          K(0.78, -0.86, 0.36, 150, 6, -4),
          K(0.84, 0.62, 0.3, 40, -6, -8),
          K(-0.72, 0.55, 0.3, 125, 10, 6),
          K(0.74, -0.68, 0.3, 40, -6, -8),
          K(0.74, 0.62, 0.3, 160, 8, 4),
          K(0, 0.62, 0.3, 105, 4, 0),
        ];

        const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
        const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
        const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
        const lerpAngle = (a: number, b: number, t: number) => a + (((b - a + 540) % 360) - 180) * t;

        const progress = () => {
          const secs = rootRef.current?.querySelectorAll('.inner-canvas > section') ?? [];
          if (!secs.length) return 0;
          const max = document.documentElement.scrollHeight - window.innerHeight;
          const tops = Array.from(secs).map((s) => Math.min(max, s.getBoundingClientRect().top + window.scrollY));
          let i = 0;
          while (i < tops.length - 2 && window.scrollY >= tops[i + 1]) i++;
          const run = Math.max(1, Math.min(window.innerHeight, (tops[i + 1] ?? tops[i] + 1) - tops[i]));
          return i + clamp((window.scrollY - ((tops[i + 1] ?? tops[i]) - run)) / run, 0, 1);
        };

        const targetAt = (pRaw: number) => {
          const P = window.innerWidth < 760 ? MOBILE : DESKTOP;
          const p = clamp(Number.isFinite(pRaw) ? pRaw : 0, 0, P.length - 1);
          const i = Math.min(P.length - 2, Math.floor(p));
          const A = P[i];
          const B = P[i + 1];
          const t = ease(clamp((p - i - 0.12) / 0.76, 0, 1));
          const mid = Math.sin(t * Math.PI);
          return {
            x: lerp(A.x, B.x, t),
            y: lerp(A.y, B.y, t) - mid * 0.22,
            s: lerp(A.s, B.s, t) * (1 + mid * 0.12),
            yaw: lerpAngle(A.yaw, B.yaw, t),
            pitch: lerp(A.pitch, B.pitch, t),
            roll: lerp(A.roll, B.roll, t),
            moving: mid,
          };
        };

        const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
        onPointerMove = (e: PointerEvent) => {
          mouse.x = (e.clientX / (window.innerWidth || 1)) * 2 - 1;
          mouse.y = 1 - (e.clientY / (window.innerHeight || 1)) * 2;
        };
        window.addEventListener('pointermove', onPointerMove);

        const cur = { ...targetAt(0) };
        const clock = new THREE.Clock();

        const loop = () => {
          if (disposed) return;
          animId = window.requestAnimationFrame(loop);
          const dt = Math.max(0.001, Math.min(clock.getDelta(), 0.05));
          const t = clock.elapsedTime;
          const tg = targetAt(progress());
          const k = 1 - Math.exp(-dt * 3.2);
          const px = cur.x;
          const py = cur.y;
          cur.x += (tg.x - cur.x) * k;
          cur.y += (tg.y - cur.y) * k;
          cur.s += (tg.s - cur.s) * k;
          cur.pitch += (tg.pitch - cur.pitch) * k;
          cur.roll += (tg.roll - cur.roll) * k;
          cur.yaw = lerpAngle(cur.yaw, tg.yaw, 1 - Math.exp(-dt * 2.6));

          const vx = (cur.x - px) / dt;
          const vy = (cur.y - py) / dt;
          const m = 1 - Math.exp(-dt * 2);
          mouse.sx += (mouse.x - mouse.sx) * m;
          mouse.sy += (mouse.y - mouse.sy) * m;

          const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
          const halfW = halfH * camera.aspect;
          const hover = Math.sin(t * 2.1) * 0.045 + Math.sin(t * 3.7) * 0.015;
          const rad = THREE.MathUtils.degToRad;

          flight.position.set(
            cur.x * halfW + Math.sin(t * 1.3) * 0.04 + mouse.sx * 0.12,
            cur.y * halfH + hover * halfH * 0.5 + mouse.sy * 0.08,
            Math.sin(t * 0.9) * 0.15
          );
          flight.scale.setScalar(halfH * 2 * 0.24 * cur.s);
          flight.rotation.set(0, -rad(cur.yaw + mouse.sx * 12), 0);

          const pitch = cur.pitch - clamp(vy * 22, -28, 28) + Math.sin(t * 2.1 + 1) * 3 + mouse.sy * 6;
          const roll = cur.roll + clamp(vx * 18, -30, 30) + Math.sin(t * 1.7) * 4;
          beeRoot.rotation.set(rad(roll), 0, rad(pitch), 'YZX');

          const freq = Math.PI * 2 * (17 + tg.moving * 5);
          for (const f of flaps) {
            const a = Math.sin(t * freq + f.userData.phase);
            f.rotation.x = -0.25 + a * 0.95;
            f.rotation.y = a * 0.18;
          }
          if (ready) renderer.render(scene, camera);
        };
        loop();
      } catch {
        // Optional decorative WebGL effect unavailable — landing page renders cleanly without it
      }
    })();

    return () => {
      disposed = true;
      if (animId) window.cancelAnimationFrame(animId);
      if (onResize) window.removeEventListener('resize', onResize);
      if (onPointerMove) window.removeEventListener('pointermove', onPointerMove);
      if (renderer) renderer.dispose();
    };
  }, []);

  // Auto-advance interactive tour tabs unless paused or lightbox open
  useEffect(() => {
    if (tourPaused || lightbox) return;
    const timer = window.setInterval(() => {
      setActiveTab((prev) => {
        const idx = TOUR_TABS.findIndex((t) => t.id === prev);
        return TOUR_TABS[(idx + 1) % TOUR_TABS.length].id;
      });
    }, 6000);
    return () => window.clearInterval(timer);
  }, [tourPaused, lightbox]);

  // Close lightbox or legal modal on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightbox(null);
        setLegalModal(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleReplay = () => {
    setReplayKey((k) => k + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const rootClasses = [
    'cc-landing-root',
    loaded ? 'cc-landing-root--loaded' : '',
    scrolled ? 'cc-landing-root--scrolled' : '',
    onDark ? 'cc-landing-root--on-dark' : '',
    videoPlaying ? 'cc-landing-root--video-playing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={rootRef} className={rootClasses}>
      <canvas ref={beeCanvasRef} id="cc-bee" aria-hidden="true" />
      <a className="skip" href="#bento">
        Skip to content
      </a>
      <div ref={progressRef} id="cc-progress" aria-hidden="true" />
      <button
        id="cc-totop"
        type="button"
        aria-label="Back to top"
        className={showTop ? 'show' : ''}
        onClick={scrollToTop}
      >
        ↑
      </button>

      <div className="mx-auto max-w-[1320px]">
        <div className="outer-frame-ring">
          <div className="inner-canvas relative" role="main" key={replayKey}>
            {/* 1. TOP NAVBAR */}
            <motion.header
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_REVEAL, delay: 0.04 }}
              className="flex items-center justify-between px-6 sm:px-10 lg:px-14 pt-6 pb-2 gap-3"
            >
              <a href="#top" className="inline-flex items-center gap-2.5 shrink-0">
                <span className="cc-logo-tile inline-flex">
                  <img
                    src="/logo-512.png"
                    alt="CommandCenter logo"
                    className="w-8 h-8 rounded-[10px] object-contain shadow-sm"
                  />
                </span>
                <span className="text-[18px] font-extrabold tracking-[-0.03em] text-[#0d0b1a]">
                  CommandCenter
                </span>
              </a>

              <nav className="hidden md:flex items-center gap-1 rounded-full bg-[#F5F4F7]/90 border border-[#EAE8F0] p-1">
                {[
                  { label: 'Overview', href: '#hero-preview', id: 'hero-preview' },
                  { label: 'Mobile', href: '#bento', id: 'bento' },
                  { label: 'Live Tour', href: '#tour', id: 'tour' },
                  { label: 'Capabilities', href: '#features', id: 'features' },
                ].map((item) => (
                  <a
                    key={item.label}
                    href={item.href}
                    className={`px-4 py-1.5 rounded-full text-[13px] font-medium text-[#4a4568] hover:text-[#0d0b1a] hover:bg-white transition-all ${
                      activeNav === item.id ? 'active' : ''
                    }`}
                  >
                    {item.label}
                  </a>
                ))}
              </nav>

              <details className="menu">
                <summary aria-label="Open menu">
                  <span />
                  <span />
                  <span />
                </summary>
                <nav
                  onClick={(e) => {
                    const detailsEl = e.currentTarget.parentElement;
                    if (detailsEl) detailsEl.removeAttribute('open');
                  }}
                >
                  <a href="#hero-preview">Overview</a>
                  <a href="#bento">Mobile</a>
                  <a href="#tour">Live Tour</a>
                  <a href="#features">Capabilities</a>
                  {isAuthenticated ? (
                    <Link to="/pulse">Open Workspace</Link>
                  ) : (
                    <>
                      <Link to="/login">Sign In</Link>
                      <Link to="/register">Get Started</Link>
                    </>
                  )}
                </nav>
              </details>

              <div className="flex items-center gap-2 shrink-0">
                {isAuthenticated ? (
                  <Link
                    to="/pulse"
                    className="btn-electric inline-flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold text-white shadow-sm"
                  >
                    <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                    <span>Open Workspace →</span>
                  </Link>
                ) : (
                  <>
                    <Link
                      to="/login"
                      className="hidden sm:inline-flex items-center rounded-full border border-[#EAE8F0] bg-white px-4 py-2 text-[13px] font-semibold text-[#0d0b1a] hover:border-[#7c5ce0] hover:text-[#3a1f8c] transition-colors"
                    >
                      Sign In
                    </Link>
                    <Link
                      to="/register"
                      className="inline-flex items-center gap-2 rounded-full border border-[#EAE8F0] bg-white px-4 py-2 text-[13px] font-semibold text-[#0d0b1a] hover:border-[#7c5ce0] hover:text-[#3a1f8c] transition-colors"
                    >
                      <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                      <span>Get Started</span>
                    </Link>
                  </>
                )}
              </div>
            </motion.header>

            {/* 2. HERO SECTION + POPULATED DESKTOP OVERVIEW */}
            <section
              id="top"
              className="relative px-6 sm:px-10 lg:px-14 pt-12 sm:pt-16 pb-10 sm:pb-14 text-center overflow-hidden"
            >
              <div className="concentric-ring w-[420px] h-[420px] top-[190px] left-1/2 -translate-x-1/2 -translate-y-1/2" />
              <div className="concentric-ring w-[660px] h-[660px] top-[190px] left-1/2 -translate-x-1/2 -translate-y-1/2" />
              <div className="concentric-ring w-[900px] h-[900px] top-[190px] left-1/2 -translate-x-1/2 -translate-y-1/2" />

              <div
                className="absolute top-[160px] left-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] h-[280px] rounded-full blur-3xl pointer-events-none opacity-45"
                style={{
                  background:
                    'radial-gradient(circle, rgba(124, 92, 224, 0.22) 0%, rgba(33, 3, 235, 0.08) 48%, transparent 72%)',
                }}
              />

              <FloatingHeroPill className="cc-pill-1 w-12 h-12 top-12 left-[6%] lg:left-[9%]" delay={0.18} duration={4.8} yOffset={10} rotate={-7}>
                <PulseIcon color="#3a1f8c" size={20} />
              </FloatingHeroPill>
              <FloatingHeroPill className="cc-pill-2 w-11 h-11 top-44 left-[3%] lg:left-[6%]" delay={0.32} duration={4.3} yOffset={8} rotate={6}>
                <BoltIcon color="#FF8A3D" size={19} />
              </FloatingHeroPill>
              <FloatingHeroPill className="cc-pill-3 px-3 py-2 top-64 left-[6%] lg:left-[8%] gap-1.5" delay={0.42} duration={5.2} yOffset={8} rotate={-4}>
                <ShieldIcon color="#22C55E" size={15} />
                <span className="text-[11px] font-bold text-[#0d0b1a]">RBAC</span>
              </FloatingHeroPill>
              <FloatingHeroPill className="cc-pill-4 w-12 h-12 top-14 right-[6%] lg:right-[9%]" delay={0.24} duration={5.0} yOffset={11} rotate={7}>
                <UsersIcon color="#5b3bd1" size={20} />
              </FloatingHeroPill>
              <FloatingHeroPill className="cc-pill-5 w-11 h-11 top-44 right-[3%] lg:right-[6%]" delay={0.36} duration={4.6} yOffset={9} rotate={-5}>
                <TargetIcon color="#7c5ce0" size={19} />
              </FloatingHeroPill>
              <FloatingHeroPill className="cc-pill-6 px-3 py-2 top-64 right-[5%] lg:right-[8%] gap-1.5" delay={0.48} duration={4.9} yOffset={9} rotate={4}>
                <SparkleIcon color="#7c5ce0" size={14} />
                <span className="text-[11px] font-bold text-[#0d0b1a]">AI Copilot</span>
              </FloatingHeroPill>

              <div className="cc-hero-copy relative z-10 max-w-4xl mx-auto" data-speed="0.18">
                <motion.div
                  initial={{ opacity: 0, y: 12, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.08 }}
                  className="inline-flex items-center gap-2 rounded-full bg-[#F5F4F7] border border-[#EAE8F0] px-3.5 py-1.5 mb-6"
                >
                  <span className="inline-flex w-2 h-2 rounded-full bg-[#7c5ce0] animate-pulse" />
                  <span className="text-[12px] font-semibold text-[#4a4568]">
                    Team Productivity &amp; AI-Mentorship • 6 Teams • 93 Members
                  </span>
                </motion.div>

                <motion.h1
                  initial={{ opacity: 0, y: 20, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.14 }}
                  className="font-bold tracking-[-0.04em] leading-[1.06] text-[#0d0b1a] mb-5"
                  style={{ fontSize: 'clamp(2.4rem, 5.4vw, 4.4rem)' }}
                >
                  <span className="block">Proof-first execution.</span>
                  <span className="block mt-1">
                    <span className="font-bold text-[#0d0b1a]">Zero </span>
                    <span className="font-medium text-[#776ab5]">surveillance needed.</span>
                  </span>
                </motion.h1>

                <motion.p
                  initial={{ opacity: 0, y: 18, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.22 }}
                  className="max-w-[660px] mx-auto text-[15px] sm:text-[17px] leading-[1.68] text-[#4a4568] mb-8"
                >
                  Daily async work-logs (<strong className="text-[#0d0b1a] font-semibold">The Pulse</strong>),
                  context-aware AI summaries, blocker resolution in <strong className="text-[#0d0b1a] font-semibold">SOS Hub</strong>,
                  and team-level visibility — built for fast, calm cohorts.
                </motion.p>

                <motion.div
                  initial={{ opacity: 0, y: 16, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.28 }}
                  className="flex flex-wrap items-center justify-center gap-3 mb-12"
                >
                  {isAuthenticated ? (
                    <Link
                      to="/pulse"
                      className="btn-electric inline-flex items-center gap-2 rounded-full px-6 py-3 text-[14px] font-semibold text-white shadow-md"
                    >
                      <span>Open Workspace</span>
                      <span aria-hidden="true">→</span>
                    </Link>
                  ) : (
                    <>
                      <Link
                        to="/register"
                        className="btn-electric inline-flex items-center gap-2 rounded-full px-6 py-3 text-[14px] font-semibold text-white shadow-md"
                      >
                        <span>Start free workspace</span>
                        <span aria-hidden="true">→</span>
                      </Link>
                      <Link
                        to="/login"
                        className="inline-flex items-center gap-2 rounded-full bg-white border border-[#EAE8F0] hover:border-[#7c5ce0]/50 px-5 py-3 text-[14px] font-semibold text-[#0d0b1a] transition-colors"
                      >
                        <span>Sign In</span>
                      </Link>
                    </>
                  )}
                  <a
                    href="#tour"
                    className="inline-flex items-center gap-2 rounded-full bg-[#F5F4F7] border border-[#EAE8F0] hover:border-[#7c5ce0]/40 px-5 py-3 text-[14px] font-semibold text-[#0d0b1a] transition-colors"
                  >
                    <span>Explore live screens</span>
                  </a>
                </motion.div>
              </div>

              {/* Real Populated Desktop Overview Showcase */}
              <div id="hero-preview" className="relative z-10 max-w-[1040px] mx-auto">
                <motion.div
                  initial={{ opacity: 0, y: 34, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.34 }}
                  className="relative"
                >
                  <BrowserMockup
                    src={ASSETS.heroDesktop}
                    alt="CommandCenter Overview populated with 12 tasks, 6 teams, 93 members, 6 projects, 5 goals, and 2 active classes"
                    urlLabel="app.commandcenter.dev/overview"
                    onZoom={() =>
                      setLightbox({
                        src: ASSETS.heroDesktop,
                        title: 'CommandCenter Overview — Desktop (Populated Workspace)',
                      })
                    }
                  />

                  <motion.div
                    animate={{ y: [0, -7, 0] }}
                    transition={{ repeat: Infinity, repeatType: 'mirror', duration: 4.5, ease: 'easeInOut' }}
                    className="hidden sm:flex absolute -top-5 -right-3 lg:-right-6 items-center gap-2.5 rounded-2xl bg-white border border-[#EAE8F0] px-3.5 py-2.5 overlay-shadow-white"
                  >
                    <div className="w-8 h-8 rounded-xl bg-[#22C55E] flex items-center justify-center shrink-0">
                      <CheckIcon size={15} />
                    </div>
                    <div className="text-left leading-tight">
                      <div className="text-[11px] font-bold text-[#0d0b1a]">93 Members Active</div>
                      <div className="text-[9.5px] text-[#4a4568]">6 teams &amp; 2 classes live</div>
                    </div>
                  </motion.div>

                  <motion.div
                    animate={{ y: [0, 6, 0] }}
                    transition={{ repeat: Infinity, repeatType: 'mirror', duration: 4.1, ease: 'easeInOut', delay: 0.4 }}
                    className="hidden sm:flex absolute -bottom-5 -left-2 lg:-left-6 items-center gap-2 rounded-2xl px-4 py-2.5 text-white overlay-shadow-purple"
                    style={{ background: 'linear-gradient(135deg, #5b3bd1 0%, #7c5ce0 100%)' }}
                  >
                    <SparkleIcon color="#FFFFFF" size={15} />
                    <div className="text-left leading-tight">
                      <div className="text-[10.5px] font-bold">Groq Llama 3.3 AI</div>
                      <div className="text-[9px] text-white/80">109 tasks tracked across classes</div>
                    </div>
                  </motion.div>
                </motion.div>
              </div>

              <img
                src={`${CF_CDN}hf_20261017_132919_c994332b-7f9d-43b5-933d-1e94faa91dd4.png`}
                alt=""
                aria-hidden="true"
                className="flower flower--cosmos"
                data-speed="-0.25"
                data-rot="8"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            </section>

            {/* 3. BREATHER TRANSITION HEADER + VIDEO + STEPS */}
            <section className="px-6 sm:px-10 pt-14 sm:pt-18 pb-6 sm:pb-8 text-center">
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.97 }}
                whileInView={{ opacity: 1, y: 0, scale: 1 }}
                viewport={{ once: true, amount: 0.35 }}
                transition={SPRING_REVEAL}
                className="max-w-3xl mx-auto"
              >
                <h2
                  className="font-bold tracking-[-0.04em] leading-[1.06] text-[#0d0b1a]"
                  style={{ fontSize: 'clamp(2.1rem, 4.4vw, 3.6rem)' }}
                >
                  <span className="block">One calm workspace.</span>
                  <span className="block mt-1">
                    <span className="font-bold text-[#0d0b1a]">Many </span>
                    <span className="font-medium text-[#776ab5]">proof-first wins.</span>
                  </span>
                </h2>
                <p className="mt-4 max-w-[560px] mx-auto text-[15px] leading-[1.66] text-[#4a4568]">
                  Replace noisy check-in meetings with clear daily momentum, automated AI digests,
                  and instant mobile visibility across every team.
                </p>
              </motion.div>

              <motion.figure
                className="product-video"
                initial={{ opacity: 0, y: 40 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={SPRING_REVEAL}
              >
                <video
                  src={ASSETS.demoVideo}
                  poster={ASSETS.demoPoster}
                  controls
                  playsInline
                  preload="metadata"
                  onPlay={() => setVideoPlaying(true)}
                  onPause={() => setVideoPlaying(false)}
                  onEnded={() => setVideoPlaying(false)}
                />
              </motion.figure>

              <ol className="steps" aria-label="How it works">
                {[
                  ['Log your Pulse', 'Share a short daily async work-log. No check-in meeting needed.'],
                  ['Get the AI summary', 'Context-aware digests show what moved and what needs attention.'],
                  ['Resolve blockers', 'Raise it in SOS Hub, discuss it live and close it with a timeline.'],
                  ['Prove the impact', 'Roll progress up into goals with evidence attached.'],
                ].map(([title, text], i) => (
                  <motion.li
                    key={title}
                    initial={{ opacity: 0, y: 40 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.3 }}
                    transition={{ ...SPRING_REVEAL, delay: i * 0.1 }}
                  >
                    <b>0{i + 1}</b>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </motion.li>
                ))}
              </ol>

              <img
                src={`${CF_CDN}hf_20261017_132924_764b726d-d37a-44cc-8eba-662d823d9a4c.png`}
                alt=""
                aria-hidden="true"
                className="flower flower--hang"
                data-speed="0.35"
                data-rot="-6"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            </section>

            {/* 4. UPGRADED ASYMMETRIC BENTO ROW (35% / 65% Split) */}
            <section id="bento" className="px-5 sm:px-9 lg:px-14 pb-12 sm:pb-16">
              <div className="grid grid-cols-1 lg:grid-cols-[35fr_65fr] gap-5 items-stretch">
                {/* LEFT CARD (35%) */}
                <motion.article
                  initial={{ opacity: 0, y: 28, scale: 0.96 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.08 }}
                  whileHover={{ y: -4, boxShadow: '0 26px 52px -18px rgba(93, 72, 171, 0.22)' }}
                  className="bento-card relative overflow-hidden p-8 sm:p-9 flex flex-col items-center justify-between text-center min-h-[440px]"
                >
                  <div className="concentric-ring w-[210px] h-[210px] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                  <div className="concentric-ring w-[320px] h-[320px] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />

                  <div className="relative z-10">
                    <p className="text-[19px] sm:text-[21px] font-semibold tracking-[-0.02em] text-[#0d0b1a]">
                      Daily Pulse Rate
                    </p>
                  </div>

                  <div className="relative z-10 my-4 w-full">
                    <AnimatedCounter target={92} suffix="%" replayKey={replayKey} />
                    <p className="mt-1.5 text-[11px] font-medium text-[#625a75] uppercase tracking-wider">
                      Weekly check-in completion
                    </p>

                    <div className="mt-6 flex items-end justify-center gap-2 h-16 px-4">
                      {PULSE_BARS.map((b, i) => (
                        <div key={i} className="flex flex-col items-center justify-end gap-1.5 flex-1 h-full">
                          <motion.div
                            initial={{ height: 0 }}
                            whileInView={{ height: `${b.h}%` }}
                            viewport={{ once: true, amount: 0.4 }}
                            transition={{ duration: 0.7, delay: 0.1 + i * 0.06, ease: [0.22, 1, 0.36, 1] }}
                            className="w-full max-w-[16px] rounded-full"
                            style={{
                              background:
                                i === 4
                                  ? 'linear-gradient(180deg, #3a1f8c 0%, #7c5ce0 100%)'
                                  : 'linear-gradient(180deg, rgba(124,92,224,0.55) 0%, rgba(124,92,224,0.22) 100%)',
                            }}
                          />
                          <span className="text-[9.5px] font-bold text-[#625a75]">{b.day}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="relative z-10 inline-flex items-center gap-1.5 rounded-full bg-white border border-[#EAE8F0] px-3 py-1.5 shadow-sm">
                    <ShieldIcon color="#22C55E" size={14} />
                    <span className="text-[11px] font-bold text-[#0d0b1a]">Hardened RBAC &amp; Audit Trails</span>
                  </div>
                </motion.article>

                {/* RIGHT CARD (65%) */}
                <motion.article
                  initial={{ opacity: 0, y: 28, scale: 0.96 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.16 }}
                  whileHover={{ y: -4, boxShadow: '0 28px 56px -18px rgba(93, 72, 171, 0.24)' }}
                  onHoverStart={() => setRightHovered(true)}
                  onHoverEnd={() => setRightHovered(false)}
                  className="bento-card relative overflow-hidden md:overflow-visible grid grid-cols-1 md:grid-cols-[43%_57%] items-stretch min-h-[440px]"
                >
                  <div className="p-8 sm:p-10 flex flex-col justify-between text-left relative z-10">
                    <div>
                      <h2
                        className="tracking-[-0.035em] leading-[1.09] mb-4"
                        style={{ fontSize: 'clamp(1.85rem, 2.8vw, 2.4rem)' }}
                      >
                        <span className="block font-bold text-[#0d0b1a]">Work anywhere.</span>
                        <span className="block font-medium text-[#776ab5] mt-0.5">Track calmly.</span>
                      </h2>
                      <p className="text-[14px] sm:text-[15px] leading-[1.68] text-[#4a4568] max-w-[300px]">
                        All your active tasks, teams, and your context-aware AI Copilot fit
                        right in your pocket. Tap a focus area below to highlight its live status.
                      </p>
                    </div>

                    <div className="mt-7">
                      <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#625a75] mb-2.5">
                        Highlight live badge
                      </p>
                      <div className="inline-flex flex-wrap items-center gap-1 rounded-full bg-white border border-[#EAE8F0] p-1 shadow-sm">
                        {([
                          { id: 'pulse', label: 'Daily Pulse' },
                          { id: 'ai', label: 'AI Copilot' },
                          { id: 'sos', label: 'SOS Alerts' },
                        ] as const).map((pill) => {
                          const active = mobileFocus === pill.id;
                          return (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => setMobileFocus(pill.id)}
                              className={`relative px-3 py-1.5 rounded-full text-[11.5px] font-semibold transition-colors cursor-pointer ${
                                active ? 'text-white' : 'text-[#4a4568] hover:text-[#0d0b1a]'
                              }`}
                            >
                              {active && (
                                <motion.span
                                  layoutId="mobileFocusPill"
                                  transition={SPRING_SNAPPY}
                                  className="absolute inset-0 rounded-full"
                                  style={{ background: 'linear-gradient(135deg, #3a1f8c 0%, #7c5ce0 100%)' }}
                                />
                              )}
                              <span className="relative z-10">{pill.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="relative flex items-end justify-center pt-10 md:pt-9 pb-0 px-4 min-h-[420px]">
                    <div className="absolute inset-0 overflow-hidden rounded-b-[24px] md:rounded-bl-none md:rounded-r-[24px] pointer-events-none">
                      <div className="concentric-ring w-[280px] h-[280px] bottom-[-40px] left-1/2 -translate-x-1/2" />
                      <div className="concentric-ring w-[390px] h-[390px] bottom-[-95px] left-1/2 -translate-x-1/2" />
                      <div
                        className="absolute w-64 h-64 rounded-full blur-3xl opacity-25 bottom-4 left-1/2 -translate-x-1/2"
                        style={{ background: 'radial-gradient(circle, #7c5ce0 0%, #3a1f8c 45%, transparent 72%)' }}
                      />
                    </div>

                    <motion.div
                      initial={{ opacity: 0, y: 28, scale: 0.96 }}
                      whileInView={{ opacity: 1, y: 0, scale: 1 }}
                      viewport={{ once: true, amount: 0.25 }}
                      transition={{ ...SPRING_REVEAL, delay: 0.18 }}
                      animate={{ y: rightHovered ? -6 : 0 }}
                      onClick={() =>
                        setLightbox({
                          src: ASSETS.mobilePreview,
                          title: 'CommandCenter Mobile Overview — 390×844 Live Capture',
                        })
                      }
                      {...keyable('Zoom mobile screenshot')}
                      className="phone-frame relative z-10 w-[232px] sm:w-[250px] rounded-t-[38px] p-[8.5px] pb-0 cursor-zoom-in"
                    >
                      <div className="absolute top-[14px] left-1/2 -translate-x-1/2 w-[66px] h-[16px] bg-[#0d0b1a] rounded-full z-20" />
                      <div className="rounded-t-[30px] overflow-hidden bg-white h-[378px] sm:h-[396px]">
                        <img
                          src={ASSETS.mobilePreview}
                          alt="CommandCenter populated mobile Overview showing active tasks and teams"
                          className="w-full h-full object-cover object-top block select-none"
                        />
                      </div>
                    </motion.div>

                    {/* Floating Card 1: 21-Day Streak */}
                    <motion.div
                      initial={{ opacity: 0, x: -20, y: 18, scale: 0.92 }}
                      whileInView={{ opacity: 1, x: 0, y: 0, scale: 1 }}
                      viewport={{ once: true, amount: 0.2 }}
                      transition={{ ...SPRING_REVEAL, delay: 0.28 }}
                      className="absolute left-0 sm:-left-6 bottom-7 z-20"
                    >
                      <motion.div
                        animate={{
                          x: rightHovered ? -14 : 0,
                          y: rightHovered ? -6 : [0, -6, 0],
                          rotate: rightHovered ? -4 : -2,
                          scale: mobileFocus === 'pulse' ? 1.09 : 0.96,
                        }}
                        transition={
                          rightHovered
                            ? SPRING_SNAPPY
                            : {
                                y: { repeat: Infinity, repeatType: 'mirror', duration: 4.6, ease: 'easeInOut' },
                                scale: SPRING_SNAPPY,
                                x: SPRING_SNAPPY,
                                rotate: SPRING_SNAPPY,
                              }
                        }
                        onClick={() => setMobileFocus('pulse')}
                        {...keyable('Highlight 21-Day Streak')}
                        className={`rounded-2xl bg-white border px-3 py-2 overlay-shadow-white cursor-pointer transition-colors ${
                          mobileFocus === 'pulse' ? 'border-[#7c5ce0] ring-2 ring-[#7c5ce0]/25' : 'border-[#EAE8F0]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-xl bg-[#F8D536] flex items-center justify-center shrink-0">
                            <BoltIcon color="#0d0b1a" size={14} />
                          </div>
                          <div className="text-left leading-tight">
                            <div className="text-[10.5px] font-bold text-[#0d0b1a]">21-Day Streak</div>
                            <div className="text-[8.5px] text-[#4a4568]">Pulse logged today</div>
                          </div>
                        </div>
                      </motion.div>
                    </motion.div>

                    {/* Floating Card 2: AI Summary Ready */}
                    <motion.div
                      initial={{ opacity: 0, x: 22, y: -10, scale: 0.92 }}
                      whileInView={{ opacity: 1, x: 0, y: 0, scale: 1 }}
                      viewport={{ once: true, amount: 0.2 }}
                      transition={{ ...SPRING_REVEAL, delay: 0.34 }}
                      className="absolute right-0 sm:-right-4 top-8 sm:top-10 z-20"
                    >
                      <motion.div
                        animate={{
                          x: rightHovered ? 14 : 0,
                          y: rightHovered ? -7 : [0, 5, 0],
                          rotate: rightHovered ? 4 : 2,
                          scale: mobileFocus === 'ai' ? 1.09 : 0.96,
                        }}
                        transition={
                          rightHovered
                            ? SPRING_SNAPPY
                            : {
                                y: { repeat: Infinity, repeatType: 'mirror', duration: 4.1, ease: 'easeInOut', delay: 0.3 },
                                scale: SPRING_SNAPPY,
                                x: SPRING_SNAPPY,
                                rotate: SPRING_SNAPPY,
                              }
                        }
                        onClick={() => setMobileFocus('ai')}
                        {...keyable('Highlight AI Summary')}
                        className={`rounded-2xl px-3.5 py-2.5 text-white overlay-shadow-purple max-w-[152px] cursor-pointer ${
                          mobileFocus === 'ai' ? 'ring-2 ring-[#3a1f8c]/40' : ''
                        }`}
                        style={{ background: 'linear-gradient(135deg, #5b3bd1 0%, #7c5ce0 100%)' }}
                      >
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <SparkleIcon color="#FFFFFF" size={12} />
                          <span className="text-[10px] font-bold">AI Summary</span>
                        </div>
                        <p className="text-[8.5px] text-white/85 leading-snug text-left">
                          12 active tasks &amp; 92% pulse velocity.
                        </p>
                      </motion.div>
                    </motion.div>

                    {/* Floating Card 3: Blocker Resolved */}
                    <motion.div
                      initial={{ opacity: 0, x: 20, y: 18, scale: 0.92 }}
                      whileInView={{ opacity: 1, x: 0, y: 0, scale: 1 }}
                      viewport={{ once: true, amount: 0.2 }}
                      transition={{ ...SPRING_REVEAL, delay: 0.4 }}
                      className="absolute right-0 sm:-right-4 bottom-8 z-20"
                    >
                      <motion.div
                        animate={{
                          x: rightHovered ? 15 : 0,
                          y: rightHovered ? 4 : [0, -5, 0],
                          rotate: rightHovered ? 2.5 : -1,
                          scale: mobileFocus === 'sos' ? 1.09 : 0.96,
                        }}
                        transition={
                          rightHovered
                            ? SPRING_SNAPPY
                            : {
                                y: { repeat: Infinity, repeatType: 'mirror', duration: 4.8, ease: 'easeInOut', delay: 0.5 },
                                scale: SPRING_SNAPPY,
                                x: SPRING_SNAPPY,
                                rotate: SPRING_SNAPPY,
                              }
                        }
                        onClick={() => setMobileFocus('sos')}
                        {...keyable('Highlight solved blockers')}
                        className={`flex items-center gap-2 rounded-2xl bg-white border px-3 py-2 overlay-shadow-white cursor-pointer transition-colors ${
                          mobileFocus === 'sos' ? 'border-[#22C55E] ring-2 ring-[#22C55E]/25' : 'border-[#EAE8F0]'
                        }`}
                      >
                        <div className="w-7 h-7 rounded-xl bg-[#22C55E] flex items-center justify-center shrink-0">
                          <CheckIcon size={14} />
                        </div>
                        <div className="text-left leading-tight">
                          <div className="text-[10px] font-bold text-[#0d0b1a]">2 SOS Solved</div>
                          <div className="text-[8.5px] text-[#4a4568]">MTTR &lt; 4 hrs</div>
                        </div>
                      </motion.div>
                    </motion.div>
                  </div>
                </motion.article>
              </div>
            </section>

            {/* 5. INTERACTIVE REAL SCREENSHOT TOUR */}
            <section
              id="tour"
              className="px-5 sm:px-9 lg:px-14 py-10 sm:py-14"
              onMouseEnter={() => setTourPaused(true)}
              onMouseLeave={() => setTourPaused(false)}
            >
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={SPRING_REVEAL}
                className="text-center max-w-2xl mx-auto mb-8"
              >
                <h2
                  className="font-bold tracking-[-0.035em] leading-[1.08] text-[#0d0b1a] mb-3"
                  style={{ fontSize: 'clamp(1.9rem, 3.6vw, 3rem)' }}
                >
                  <span>Deep workflows. </span>
                  <span className="font-medium text-[#776ab5]">Real populated views.</span>
                </h2>
                <p className="text-[15px] text-[#4a4568]">
                  Click any tab or hover to pause — click any screenshot to zoom in at full resolution.
                </p>
              </motion.div>

              <div className="flex justify-center mb-7">
                <div className="inline-flex flex-wrap items-center justify-center gap-1 rounded-full bg-[#F5F4F7] border border-[#EAE8F0] p-1.5">
                  {TOUR_TABS.map((tab) => {
                    const active = tab.id === activeTab;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(tab.id);
                          setTourPaused(true);
                        }}
                        className={`relative px-4 py-2 rounded-full text-[13px] font-semibold transition-colors cursor-pointer ${
                          active ? 'text-white' : 'text-[#4a4568] hover:text-[#0d0b1a]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="activeTourTabV2"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 rounded-full"
                            style={{ background: 'linear-gradient(135deg, #3a1f8c 0%, #7c5ce0 100%)' }}
                          />
                        )}
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bento-card p-6 sm:p-8 lg:p-10 relative overflow-hidden">
                <div className="absolute top-0 left-0 right-0 h-[3px] bg-[#EAE8F0]/70 overflow-hidden">
                  <motion.div
                    key={`${activeTab}-${tourPaused}`}
                    initial={{ width: '0%' }}
                    animate={{ width: '100%' }}
                    transition={{ duration: tourPaused || lightbox ? 0 : 6, ease: 'linear' }}
                    className="h-full"
                    style={{ background: 'linear-gradient(90deg, #3a1f8c 0%, #7c5ce0 100%)' }}
                  />
                </div>

                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentTab.id}
                    initial={{ opacity: 0, y: 14, scale: 0.985 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -10, scale: 0.985 }}
                    transition={SPRING_SNAPPY}
                    className="grid grid-cols-1 lg:grid-cols-[36%_64%] gap-8 items-center"
                  >
                    <div className="text-left">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[#EAE8F0] px-3 py-1 text-[11px] font-bold text-[#5b3bd1] mb-4">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#7c5ce0]" />
                        {currentTab.eyebrow}
                      </span>
                      <h3 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.03em] leading-[1.1] text-[#0d0b1a] mb-3.5">
                        <span className="block">{currentTab.titleDark}</span>
                        <span className="block font-medium text-[#776ab5]">{currentTab.titleMuted}</span>
                      </h3>
                      <p className="text-[14.5px] leading-[1.68] text-[#4a4568] mb-5">{currentTab.description}</p>

                      <div className="grid grid-cols-3 gap-2 mb-5">
                        {currentTab.stats.map((s) => (
                          <div key={s.label} className="rounded-xl bg-white border border-[#EAE8F0] px-3 py-2 text-center">
                            <div className="cc-tour-stat-value text-[17px] font-extrabold leading-none">{s.value}</div>
                            <div className="cc-tour-stat-label text-[10px] font-semibold mt-1">{s.label}</div>
                          </div>
                        ))}
                      </div>

                      <ul className="space-y-2">
                        {currentTab.bullets.map((b) => (
                          <li key={b} className="flex items-start gap-2.5 text-[13px] font-medium text-[#3C3346]">
                            <span className="mt-0.5 w-4 h-4 rounded-full bg-[#22C55E]/20 flex items-center justify-center shrink-0">
                              <CheckIcon color="#4ADE80" size={10} />
                            </span>
                            <span>{b}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <BrowserMockup
                        src={currentTab.image}
                        alt={`CommandCenter ${currentTab.label} real populated screenshot`}
                        urlLabel={currentTab.urlLabel}
                        onZoom={() =>
                          setLightbox({
                            src: currentTab.image,
                            title: `CommandCenter ${currentTab.label} — Populated Capture`,
                          })
                        }
                      />
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>

              <img
                src={`${CF_CDN}hf_20261017_132926_a7892ae5-8052-4e4b-96a8-ccbdcaaaa5ad.png`}
                alt=""
                aria-hidden="true"
                className="flower flower--iris"
                data-speed="-0.3"
                data-rot="10"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            </section>

            {/* 6. 2x2 FEATURE BENTO GRID */}
            <section id="features" className="px-5 sm:px-9 lg:px-14 py-8 sm:py-12">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Top-Left Wide (7 cols): Interactive AI Work Copilot */}
                <motion.article
                  initial={{ opacity: 0, y: 24, scale: 0.97 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={SPRING_REVEAL}
                  whileHover={{ y: -4, boxShadow: '0 22px 44px -18px rgba(93, 72, 171, 0.2)' }}
                  className="bento-card lg:col-span-7 p-7 sm:p-9 text-left flex flex-col justify-between"
                >
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-[#7c5ce0]/12 text-[#5b3bd1] px-3 py-1 text-[11px] font-bold mb-4">
                      <SparkleIcon color="#5b3bd1" size={12} />
                      <span>AI Work Copilot</span>
                    </div>
                    <h3 className="text-[24px] sm:text-[28px] font-bold tracking-[-0.03em] leading-[1.12] text-[#0d0b1a] mb-2">
                      <span>Ask anything. </span>
                      <span className="font-medium text-[#776ab5]">Get real context.</span>
                    </h3>
                    <p className="text-[14px] leading-[1.64] text-[#4a4568] mb-5 max-w-lg">
                      Powered by Groq Llama 3.3 — try clicking a prompt below to see how Copilot
                      summarizes your actual teams, tasks, and blockers.
                    </p>
                  </div>

                  <div>
                    <div className="flex flex-wrap gap-2 mb-4">
                      {COPILOT_PROMPTS.map((p, idx) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => setCopilotIdx(idx)}
                          className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold border transition-all cursor-pointer ${
                            copilotIdx === idx
                              ? 'bg-[#0d0b1a] text-white border-[#0d0b1a]'
                              : 'bg-white text-[#4a4568] border-[#EAE8F0] hover:border-[#7c5ce0]/50'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={copilotIdx}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.2 }}
                        className="rounded-2xl bg-white border border-[#EAE8F0] p-4 text-[13px] leading-[1.6] text-[#3C3346] shadow-sm flex items-start gap-3"
                      >
                        <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#3a1f8c] to-[#7c5ce0] flex items-center justify-center shrink-0 mt-0.5">
                          <SparkleIcon color="#FFFFFF" size={13} />
                        </span>
                        <span>{COPILOT_PROMPTS[copilotIdx].reply}</span>
                      </motion.div>
                    </AnimatePresence>
                  </div>
                </motion.article>

                {/* Top-Right Narrow (5 cols): Zero-Surveillance Privacy */}
                <motion.article
                  initial={{ opacity: 0, y: 24, scale: 0.97 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.08 }}
                  whileHover={{ y: -4, boxShadow: '0 22px 44px -18px rgba(93, 72, 171, 0.2)' }}
                  className="bento-card lg:col-span-5 p-7 sm:p-9 text-left flex flex-col justify-between"
                >
                  <div>
                    <div className="w-11 h-11 rounded-2xl bg-[#22C55E]/15 flex items-center justify-center mb-5">
                      <ShieldIcon color="#16A34A" size={22} />
                    </div>
                    <h3 className="text-[24px] sm:text-[26px] font-bold tracking-[-0.03em] leading-[1.14] text-[#0d0b1a] mb-3">
                      <span>Zero surveillance. </span>
                      <span className="font-medium text-[#776ab5]">Full trust.</span>
                    </h3>
                    <p className="text-[14px] leading-[1.64] text-[#4a4568]">
                      No screenshot capture, no mouse-jiggle tracking, and no creepy idle timers.
                      Built for autonomous teams who care about shipped outcomes.
                    </p>
                  </div>
                  <div className="mt-6 flex flex-wrap gap-2">
                    {['No screen recording', 'No keyloggers', 'Team-level insights'].map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-white border border-[#EAE8F0] px-3 py-1 text-[11px] font-semibold text-[#4a4568]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </motion.article>

                {/* Bottom-Left Narrow (5 cols): Enterprise-Grade Auth */}
                <motion.article
                  initial={{ opacity: 0, y: 24, scale: 0.97 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.1 }}
                  whileHover={{ y: -4, boxShadow: '0 22px 44px -18px rgba(93, 72, 171, 0.2)' }}
                  className="bento-card lg:col-span-5 p-7 sm:p-9 text-left flex flex-col justify-between"
                >
                  <div>
                    <div className="w-11 h-11 rounded-2xl bg-[#3a1f8c]/10 flex items-center justify-center mb-5 text-[16px] font-extrabold text-[#3a1f8c]">
                      @
                    </div>
                    <h3 className="text-[24px] sm:text-[26px] font-bold tracking-[-0.03em] leading-[1.14] text-[#0d0b1a] mb-3">
                      <span>Dual-verified auth. </span>
                      <span className="font-medium text-[#776ab5]">Hardened RBAC.</span>
                    </h3>
                    <p className="text-[14px] leading-[1.64] text-[#4a4568]">
                      6-digit email OTP with atomic cross-invalidation, Google OAuth 2.0 PKCE,
                      optional TOTP 2FA, and strict team-private read isolation.
                    </p>
                  </div>
                  <div className="mt-6 flex items-center gap-2 text-[12px] font-bold text-[#16A34A]">
                    <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                    <span>Enterprise JWT + Session Control</span>
                  </div>
                </motion.article>

                {/* Bottom-Right Wide (7 cols): Team Pulse Velocity Chart */}
                <motion.article
                  initial={{ opacity: 0, y: 24, scale: 0.97 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ ...SPRING_REVEAL, delay: 0.14 }}
                  whileHover={{ y: -4, boxShadow: '0 22px 44px -18px rgba(93, 72, 171, 0.2)' }}
                  className="bento-card lg:col-span-7 p-7 sm:p-9 text-left flex flex-col justify-between"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
                    <div>
                      <h3 className="text-[24px] sm:text-[28px] font-bold tracking-[-0.03em] leading-[1.12] text-[#0d0b1a] mb-2">
                        <span>Keep tabs </span>
                        <span className="font-medium text-[#776ab5]">on every team.</span>
                      </h3>
                      <p className="text-[14px] text-[#4a4568] max-w-sm">
                        Clear distribution of active tasks across your 6 workspaces at a glance.
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[#F8D536] px-4 py-2 text-left shrink-0 shadow-sm">
                      <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#0d0b1a]/70">
                        Active Work
                      </div>
                      <div className="text-[17px] font-extrabold text-[#0d0b1a] leading-tight">
                        109 Tasks
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-white border border-[#EAE8F0] p-5 shadow-sm">
                    <div className="grid grid-cols-6 gap-3 items-end h-28">
                      {VELOCITY_BARS.map((bar, i) => (
                        <div key={bar.label} className="flex flex-col items-center gap-1.5 h-full justify-end">
                          <span className="text-[10.5px] font-bold text-[#0d0b1a]">{bar.pct}%</span>
                          <motion.div
                            initial={{ height: 0 }}
                            whileInView={{ height: `${Math.min(100, bar.pct * 2.2)}%` }}
                            viewport={{ once: true, amount: 0.4 }}
                            transition={{ duration: 0.8, delay: 0.08 + i * 0.07, ease: [0.22, 1, 0.36, 1] }}
                            className="w-full max-w-[38px] rounded-t-xl rounded-b-md"
                            style={{ backgroundColor: bar.color }}
                          />
                          <span className="text-[10px] font-semibold text-[#625a75]">{bar.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.article>
              </div>

              <img
                src={`${CF_CDN}hf_20261017_132921_d71538ea-5066-4372-963a-2f2d6468374f.png`}
                alt=""
                aria-hidden="true"
                className="flower flower--passion"
                data-speed="-0.2"
                data-rot="-10"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            </section>

            {/* 7. FAQ & CTA BANNER */}
            <section id="cta" className="px-5 sm:px-9 lg:px-14 pt-6 pb-12 sm:pb-16">
              <div className="faq">
                <h2>Common questions</h2>
                {FAQ_ITEMS.map(([q, a]) => (
                  <details key={q}>
                    <summary>{q}</summary>
                    <p>{a}</p>
                  </details>
                ))}
              </div>

              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.97 }}
                whileInView={{ opacity: 1, y: 0, scale: 1 }}
                viewport={{ once: true, amount: 0.3 }}
                transition={SPRING_REVEAL}
                className="relative overflow-hidden rounded-[28px] border border-[#EAE8F0] bg-[#F5F4F7] px-6 sm:px-12 py-12 sm:py-14 text-center"
              >
                <div className="concentric-ring w-[320px] h-[320px] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                <div className="concentric-ring w-[540px] h-[540px] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />

                <div className="relative z-10 max-w-2xl mx-auto">
                  <h2
                    className="font-bold tracking-[-0.035em] leading-[1.08] text-[#0d0b1a] mb-4"
                    style={{ fontSize: 'clamp(1.85rem, 3.4vw, 2.75rem)' }}
                  >
                    <span>Ready to align your team </span>
                    <span className="font-medium text-[#776ab5]">without the noise?</span>
                  </h2>
                  <p className="text-[15px] text-[#4a4568] mb-8">
                    Create your CommandCenter workspace or sign in to continue with your cohorts, Daily Pulse, and AI Copilot.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    {isAuthenticated ? (
                      <Link
                        to="/pulse"
                        className="btn-electric inline-flex items-center gap-2 rounded-full px-6 py-3 text-[14px] font-semibold text-white shadow-md"
                      >
                        <span>Open Workspace</span>
                        <span aria-hidden="true">→</span>
                      </Link>
                    ) : (
                      <>
                        <Link
                          to="/register"
                          className="btn-electric inline-flex items-center gap-2 rounded-full px-6 py-3 text-[14px] font-semibold text-white shadow-md"
                        >
                          <span>Start free workspace</span>
                          <span aria-hidden="true">→</span>
                        </Link>
                        <Link
                          to="/login"
                          className="inline-flex items-center gap-2 rounded-full bg-white border border-[#EAE8F0] px-5 py-3 text-[14px] font-semibold text-[#0d0b1a] hover:border-[#7c5ce0]/40 transition-colors"
                        >
                          <span>Sign In</span>
                        </Link>
                      </>
                    )}
                    <a
                      href="#top"
                      className="inline-flex items-center gap-2 rounded-full bg-white border border-[#EAE8F0] px-5 py-3 text-[14px] font-semibold text-[#0d0b1a] hover:border-[#7c5ce0]/40 transition-colors"
                    >
                      <span>Back to top ↑</span>
                    </a>
                  </div>
                </div>
              </motion.div>

              <div className="mt-8 pt-6 border-t border-[#EAE8F0] flex flex-col sm:flex-row items-center justify-between gap-3 text-[12px] text-[#625a75]">
                <div className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#7c5ce0]" />
                  <span>CommandCenter — Team Productivity &amp; AI-Mentorship</span>
                </div>
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={handleReplay}
                    className="font-semibold text-[#5b3bd1] hover:text-[#3a1f8c] transition-colors cursor-pointer"
                  >
                    Replay animations ↻
                  </button>
                </div>
              </div>
            </section>

            {/* FOOTER */}
            <footer className="site-foot">
              <div className="wrap">
                <div>
                  <strong>CommandCenter</strong>
                  <p>Team Productivity &amp; AI-Mentorship. Proof-first execution, zero surveillance needed.</p>
                </div>
                <div className="cols">
                  <div>
                    <h2>Explore</h2>
                    <a href="#top">Overview</a>
                    <a href="#bento">Mobile</a>
                    <a href="#tour">Live Tour</a>
                    <a href="#features">Capabilities</a>
                    {isAuthenticated ? (
                      <Link to="/pulse">Open Workspace</Link>
                    ) : (
                      <>
                        <Link to="/login">Sign In</Link>
                        <Link to="/register">Create Account</Link>
                      </>
                    )}
                  </div>
                  <div>
                    <h2>Legal</h2>
                    {(
                      [
                        ['privacy', 'Privacy Policy'],
                        ['terms', 'Terms & Conditions'],
                        ['refund', 'Workspace Access'],
                        ['cookies', 'Cookie Policy'],
                        ['deletion', 'Delete my data'],
                      ] as Array<[LegalDocId, string]>
                    ).map(([id, label]) => (
                      <button type="button" key={id} onClick={() => setLegalModal(id)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="legal">
                © 2026 CommandCenter. All rights reserved. Contact:{' '}
                <a href="mailto:commandcenter.study@gmail.com" style={{ display: 'inline' }}>
                  commandcenter.study@gmail.com
                </a>
              </div>
            </footer>
          </div>
        </div>
      </div>

      {/* FULLSCREEN SCREENSHOT LIGHTBOX MODAL */}
      <AnimatePresence>
        {lightbox && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightbox(null)}
            className="fixed inset-0 z-50 bg-[#0D0A19]/80 backdrop-blur-md flex items-center justify-center p-4 sm:p-8 cursor-zoom-out"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={SPRING_SNAPPY}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label={lightbox.title}
              className="max-w-5xl w-full rounded-[24px] bg-white border border-[#EAE8F0] overflow-hidden shadow-2xl cursor-default"
            >
              <div className="flex items-center justify-between px-5 py-3 bg-[#F8F7FA] border-b border-[#EAE8F0]">
                <span className="text-[13px] font-bold text-[#0d0b1a]">{lightbox.title}</span>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  autoFocus
                  className="rounded-full bg-white border border-[#EAE8F0] hover:border-[#7c5ce0] px-3 py-1 text-[12px] font-semibold text-[#0d0b1a] cursor-pointer"
                >
                  Close ✕
                </button>
              </div>
              <div className="max-h-[82vh] overflow-auto bg-[#F8FAFC] p-3 flex justify-center">
                <img
                  src={lightbox.src}
                  alt={lightbox.title}
                  className="max-w-full max-h-[76vh] w-auto h-auto rounded-xl border border-[#EAE8F0]"
                />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* LEGAL DOC MODAL */}
      <AnimatePresence>
        {legalModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLegalModal(null)}
            className="fixed inset-0 z-50 bg-[#0D0A19]/70 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={SPRING_SNAPPY}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="cc-legal-heading"
              className="w-[min(680px,92vw)] max-h-[85vh] overflow-y-auto rounded-[22px] bg-white p-7 text-[#0d0b1a] shadow-2xl"
            >
              <div className="flex items-start justify-between gap-4 mb-3">
                <h2 id="cc-legal-heading" className="text-[24px] font-bold">
                  {LEGAL_DOCS[legalModal].title}
                </h2>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setLegalModal(null)}
                  autoFocus
                  className="w-9 h-9 rounded-full bg-[#e7e3fb] text-[#0d0b1a] font-semibold flex items-center justify-center shrink-0 cursor-pointer hover:bg-[#d9d2f8]"
                >
                  ✕
                </button>
              </div>
              <div className="space-y-4">
                {LEGAL_DOCS[legalModal].sections.map((sec) => (
                  <div key={sec.h}>
                    <h3 className="text-[15px] font-bold text-[#0d0b1a] mb-1">{sec.h}</h3>
                    <p className="text-[13.5px] leading-[1.65] text-[#4a4568]">{sec.p}</p>
                  </div>
                ))}
              </div>
              {LEGAL_DOCS[legalModal].linkTo && (
                <div className="mt-5 pt-4 border-t border-[#EAE8F0]">
                  <Link
                    to={LEGAL_DOCS[legalModal].linkTo!.to}
                    onClick={() => setLegalModal(null)}
                    className="text-[13px] font-semibold text-[#5b3bd1] hover:text-[#3a1f8c]"
                  >
                    {LEGAL_DOCS[legalModal].linkTo!.label}
                  </Link>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
