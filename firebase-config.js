/**
 * Christmas Teocalli — Configuración e Inicialización de Firebase (SDK v13.2.0 Modular)
 * Optimizado para Plan Spark (Lecturas bajo demanda con getDocs / getDoc, sin listeners continuos).
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js";
import { getAnalytics, isSupported as isAnalyticsSupported } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-analytics.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc
} from "https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyAK4ACc_R14mqdLUHEOWeF6rEjdU3iDPG8",
  authDomain: "christmas-teocalli.firebaseapp.com",
  projectId: "christmas-teocalli",
  storageBucket: "christmas-teocalli.firebasestorage.app",
  messagingSenderId: "853942221370",
  appId: "1:853942221370:web:844105b5feada438e15303",
  measurementId: "G-HW6XEYRC5C"
};

export const isPlaceholderConfig = false;

// Inicializar Firebase y Cloud Firestore
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// Inicializar Analytics de forma segura
isAnalyticsSupported()
  .then((supported) => {
    if (supported) getAnalytics(app);
  })
  .catch(() => {});

export const BAILARINES_COLLECTION = "bailarines";

export {
  app,
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc
};
