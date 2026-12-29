import React, { useState, useEffect, useRef, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  addDoc,
  deleteDoc,
  collection,
  onSnapshot,
} from 'firebase/firestore';
import {
  Sparkles,
  Upload,
  FileText,
  Image as ImageIcon,
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  Clock,
  Share2,
  Copy,
  Users,
  BarChart3,
  Download,
  ArrowRight,
  ArrowLeft,
  Flag,
  RotateCcw,
  BookOpen,
  GraduationCap,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Edit3,
  Award,
  Search,
  Layers,
} from 'lucide-react';

// ==========================================
// FIREBASE INITIALIZATION (OUTSIDE COMPONENT)
// ==========================================
const firebaseConfig =
  typeof __firebase_config !== 'undefined'
    ? JSON.parse(__firebase_config)
    : {
         apiKey: "",
  authDomain: "examflow-aii.firebaseapp.com",
  projectId: "examflow-aii",
  storageBucket: "examflow-aii.firebasestorage.app",
  messagingSenderId: "87383520717",
  appId: "1:87383520717:web:6bfddfe6c0d72d756d4084",
  measurementId: "G-KD0PFJZLXM"
      };
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';

function generateTestCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'EX';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      const base64 = result.split(',')[1];
      resolve({
        base64,
        mimeType: file.type || (file.name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
        name: file.name,
        size: file.size,
      });
    };
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

async function fetchWithBackoff(url, options, maxRetries = 3) {
  let delay = 1000;
  for (let i = 0; i < maxRetries; i++) {
    try {
      const response = await fetch(url, options);
      if (response.ok) return response;
      if (response.status === 429 || response.status >= 500) {
        await new Promise((res) => setTimeout(res, delay));
        delay *= 2;
        continue;
      }
      return response;
    } catch (err) {
      if (i === maxRetries - 1) throw err;
      await new Promise((res) => setTimeout(res, delay));
      delay *= 2;
    }
  }
  throw new Error('Request failed after multiple retries.');
}

async function extractQuestionsWithGemini(uploadedFiles) {
  const apiKey = 'AQ.Ab8RN6KGi0IidaDYAsAD-qyyK-lRj6ya5L1_sa0apudPmazBiA'; // Paste your Gemini API key here for standalone hosting
  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${apiKey}`;

  const promptText = `You are an expert exam digitization AI. Carefully analyze ALL the attached question paper images or PDF documents.
Extract EVERY single multiple-choice question (MCQ) you find—even if there are 75 or more questions. Do not skip any question.
For each question, return:
- question: The complete question text (cleanly formatted).
- options: An array of exactly 4 strings representing Option A, B, C, D.
- correctIndex: The 0-based index (0 for A, 1 for B, 2 for C, 3 for D) if visible, else 0.
- hasAnswerKey: true if answer was visible, else false.
Return ONLY valid JSON matching the requested schema.`;

  const parts = [{ text: promptText }];
  for (const fileObj of uploadedFiles) {
    parts.push({
      inlineData: {
        mimeType: fileObj.mimeType,
        data: fileObj.base64,
      },
    });
  }

  const payload = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            question: { type: 'STRING' },
            options: { type: 'ARRAY', items: { type: 'STRING' } },
            correctIndex: { type: 'INTEGER' },
            hasAnswerKey: { type: 'BOOLEAN' },
          },
          propertyOrdering: ['question', 'options', 'correctIndex', 'hasAnswerKey'],
        },
      },
    },
  };

  const response = await fetchWithBackoff(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`AI extraction failed (${response.status}): ${errText.slice(0, 180)}`);
  }

  const result = await response.json();
  const text = result?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('AI returned an empty response.');

  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error('Unexpected JSON format from AI.');

  return parsed.map((q, idx) => ({
    id: `q_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    question: q.question || `Question ${idx + 1}`,
    options:
      Array.isArray(q.options) && q.options.length >= 4
        ? q.options.slice(0, 4)
        : ['Option A', 'Option B', 'Option C', 'Option D'],
    correctIndex:
      typeof q.correctIndex === 'number' && q.correctIndex >= 0 && q.correctIndex <= 3
        ? q.correctIndex
        : 0,
    hasAnswerKey: Boolean(q.hasAnswerKey),
  }));
}

export default function App() {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [allTests, setAllTests] = useState([]);
  const [allResults, setAllResults] = useState([]);
  const [mode, setMode] = useState('landing');
  const [teacherTab, setTeacherTab] = useState('create');
  const [selectedTestForAnalytics, setSelectedTestForAnalytics] = useState(null);
  const [toast, setToast] = useState(null);
  const [confirmModal, setConfirmModal] = useState(null);
  const [urlTestId, setUrlTestId] = useState('');

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    const initAuth = async () => {
      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        } else {
          await signInAnonymously(auth);
        }
      } catch (err) {
        console.error('Auth init error:', err);
      }
    };
    initAuth();
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;
    const testsCol = collection(db, 'artifacts', appId, 'public', 'data', 'tests');
    const unsubTests = onSnapshot(testsCol, (snapshot) => {
      const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setAllTests(list);
    });
    const resultsCol = collection(db, 'artifacts', appId, 'public', 'data', 'results');
    const unsubResults = onSnapshot(resultsCol, (snapshot) => {
      const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
      setAllResults(list);
    });
    return () => {
      unsubTests();
      unsubResults();
    };
  }, [user]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const tid = params.get('testId') || hashParams.get('testId');
    if (tid) {
      setUrlTestId(tid.toUpperCase());
      setMode('student');
    }
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans flex flex-col">
      {toast && (
        <div className="fixed top-4 right-4 z-50 max-w-sm">
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium bg-emerald-50 border-emerald-200 text-emerald-800">
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
            <span>{toast.message}</span>
          </div>
        </div>
      )}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <button onClick={() => setMode('landing')} className="flex items-center gap-2 font-extrabold text-lg">
            <Sparkles className="w-5 h-5 text-indigo-600" /> ExamFlow AI
          </button>
          <div className="flex gap-2">
            <button onClick={() => setMode('teacher')} className="px-3.5 py-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white">
              Teacher
            </button>
            <button onClick={() => setMode('student')} className="px-3.5 py-2 rounded-lg text-sm font-semibold bg-slate-100 text-slate-800">
              Student
            </button>
          </div>
        </div>
      </header>
      <main className="flex-1 max-w-5xl mx-auto w-full px-4 py-12 text-center">
        {!authReady ? (
          <p className="text-slate-500">Connecting...</p>
        ) : (
          <div>
            <h1 className="text-3xl font-extrabold">ExamFlow AI Ready</h1>
            <p className="text-slate-600 mt-2">
              Published Tests: {allTests.length} • Submissions: {allResults.length} • Code: {urlTestId || 'None'}
            </p>
          </div>
        )}
      </main>
    </div>
  );
}