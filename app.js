/**
 * Christmas Teocalli — Lógica Principal (SPA Optimizada para Plan Spark de Firebase)
 *
 * Características:
 *  1. Cero listeners continuos (onSnapshot desactivado).
 *  2. Carga única (getDocs) con caché local en sessionStorage / localStorage (TTL 12 min = 0 lecturas al navegar/refrescar).
 *  3. Botón "Actualizar árbol" con debounce (15s) para invalidar caché bajo demanda.
 *  4. Árbol de Navidad con 10 slots fijos y rotación asíncrona desfasada en memoria (cuando N > 10) sin duplicados.
 *  5. Carrusel dinámico (5 bailarines por vista en escritorio, adaptativo en móvil, auto-avance cada 6s con pauseOnHover).
 *  6. Modo "¡Sorpréndeme! 🎁", Género, Permiso de Regalos de Broma/Chuscos y 8 categorías detalladas con toggles reactivos ("Sí acepto" / "No por ahora").
 *  7. Control de acceso por Teléfono + Palabra Clave (SHA-256), getDoc (1 lectura), setDoc (1 escritura) y foto comprimida a Base64/WebP.
 */

import {
  db,
  BAILARINES_COLLECTION,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  isPlaceholderConfig
} from "./firebase-config.js?v=5";

/* ==========================================================================
   CONSTANTES DE CACHÉ, MESAS DE LA POSADA, ADMIN, ÁRBOL (10 SLOTS) Y CARRUSEL
   ========================================================================== */
const CACHE_STORAGE_KEY = "christmas_teocalli_dancers_cache_v6";
const CACHE_TTL_MS = 12 * 60 * 1000; // 12 minutos de vigencia
const REFRESH_DEBOUNCE_MS = 15 * 1000; // Cooldown de 15s para refresco manual

const ADMIN_USER = "admin";
const ADMIN_PASS = "Teocalli9876543210";
const ADMIN_SESSION_KEY = "christmas_teocalli_admin_logged_v1";

const POSADA_MESAS = [
  { id: 1, nombre: "Mesa 1", color: "Verde", cssClass: "mesa-verde" },
  { id: 2, nombre: "Mesa 2", color: "Azul", cssClass: "mesa-azul" },
  { id: 3, nombre: "Mesa 3", color: "Rosa", cssClass: "mesa-rosa" },
  { id: 4, nombre: "Mesa 4", color: "Naranja", cssClass: "mesa-naranja" },
  { id: 5, nombre: "Mesa 5", color: "Amarillo", cssClass: "mesa-amarillo" },
  { id: 6, nombre: "Mesa 6", color: "Morado", cssClass: "mesa-morado" }
];

function getMesaInfo(mesaVal) {
  const num = Number(mesaVal);
  if (!Number.isInteger(num)) return null;
  return POSADA_MESAS.find((m) => m.id === num) || null;
}

function renderMesaPillHtml(mesaVal, { showPending = false, size = "md" } = {}) {
  const mesa = getMesaInfo(mesaVal);
  if (mesa) {
    return `<span class="mesa-pill mesa-pill-${size} ${mesa.cssClass}"><span class="mesa-dot" aria-hidden="true"></span>${escapeHtml(mesa.nombre)} · ${escapeHtml(mesa.color)}</span>`;
  }
  if (showPending) {
    return `<span class="mesa-pill mesa-pill-${size} mesa-sin-asignar">⏳ Mesa por asignar</span>`;
  }
  return "";
}

const MAX_TREE_SLOTS = 10;
const SLOT_ROTATION_INTERVALS = [
  11500, 13200, 9800, 14800, 12100,
  13900, 10600, 15500, 11900, 14200
];
const ORNAMENT_COLOR_CLASSES = [
  "ornament-gold",
  "ornament-red",
  "ornament-pine",
  "ornament-cream"
];

const CAROUSEL_AUTO_MS = 6000; // 6 segundos por página

/* ==========================================================================
   ESTADO EN MEMORIA
   ========================================================================== */
let allDancers = [];
let filteredDancers = [];
let currentSearchQuery = "";

let slotAssignments = new Array(MAX_TREE_SLOTS).fill(null);
let slotTimers = new Array(MAX_TREE_SLOTS).fill(null);
let slotHovered = new Array(MAX_TREE_SLOTS).fill(false);
let rotationQueueCursor = 0;

let carouselCurrentPage = 0;
let carouselTimer = null;
let isCarouselHovered = false;

let activeModalDancer = null;
let lastManualRefreshTime = 0;

let isAdminAuthenticated = false;
try {
  isAdminAuthenticated = sessionStorage.getItem(ADMIN_SESSION_KEY) === "1";
} catch {
  isAdminAuthenticated = false;
}
let adminSearchQuery = "";
let adminMesaFilter = "all";

/* ==========================================================================
   REFERENCIAS AL DOM
   ========================================================================== */
const viewIndex = document.getElementById("view-index");
const viewAdmin = document.getElementById("view-admin");
const navTreeBtn = document.getElementById("navTreeBtn");
const navAdminBtn = document.getElementById("navAdminBtn");

const searchInput = document.getElementById("searchInput");
const clearSearchBtn = document.getElementById("clearSearchBtn");
const dancerCountText = document.getElementById("dancerCountText");
const refreshTreeBtn = document.getElementById("refreshTreeBtn");
const refreshIcon = document.getElementById("refreshIcon");

const ornamentSlotButtons = Array.from(
  document.querySelectorAll("#ornamentsLayer .tree-ornament")
);
const treeRotationHint = document.getElementById("treeRotationHint");

// Carrusel
const carouselWrapper = document.getElementById("carouselWrapper");
const dancersCarouselTrack = document.getElementById("dancersCarouselTrack");
const carouselPrevBtn = document.getElementById("carouselPrevBtn");
const carouselNextBtn = document.getElementById("carouselNextBtn");
const carouselDots = document.getElementById("carouselDots");

// Modal de Wishlist
const wishlistModal = document.getElementById("wishlistModal");
const closeModalBtn = document.getElementById("closeModalBtn");
const modalAvatarImg = document.getElementById("modalAvatarImg");
const modalAvatarInitials = document.getElementById("modalAvatarInitials");
const modalDancerName = document.getElementById("modalDancerName");
const modalHeaderSubtags = document.getElementById("modalHeaderSubtags");
const modalDynamicBody = document.getElementById("modalDynamicBody");
const modalUpdatedAt = document.getElementById("modalUpdatedAt");
const modalDownloadPdfBtn = document.getElementById("modalDownloadPdfBtn");
const downloadPdfBtnText = document.getElementById("downloadPdfBtnText");
const downloadPdfSpinner = document.getElementById("downloadPdfSpinner");

// Panel Administrador — Acceso y Gestión de Mesas
const adminLoginForm = document.getElementById("adminLoginForm");
const adminUserInput = document.getElementById("adminUser");
const adminPasswordInput = document.getElementById("adminPassword");
const toggleAdminPassBtn = document.getElementById("toggleAdminPassBtn");
const adminHeaderDesc = document.getElementById("adminHeaderDesc");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const adminDashboard = document.getElementById("adminDashboard");
const adminRefreshBtn = document.getElementById("adminRefreshBtn");
const adminMesaSummary = document.getElementById("adminMesaSummary");
const adminSearchInput = document.getElementById("adminSearchInput");
const adminClearSearchBtn = document.getElementById("adminClearSearchBtn");
const adminListCount = document.getElementById("adminListCount");
const adminDancersList = document.getElementById("adminDancersList");

const toastContainer = document.getElementById("toastContainer");

/* ==========================================================================
   1. NAVEGACIÓN SPA (#index / #admin) — EDICIÓN PÚBLICA DESHABILITADA
   ========================================================================== */
function handleRouteChange() {
  const hash = window.location.hash || "#index";

  if (hash.startsWith("#bailarin")) {
    showToast("🔒 El registro y edición de deseos ya está cerrado.", "error");
    window.location.hash = "#index";
    return;
  }

  if (hash.startsWith("#admin")) {
    viewIndex.classList.add("hidden");
    if (viewAdmin) viewAdmin.classList.remove("hidden");
    if (navTreeBtn) navTreeBtn.classList.remove("active");
    if (navAdminBtn) navAdminBtn.classList.add("active");
    stopTreeRotationTimers();
    stopCarouselTimer();
    window.scrollTo({ top: 0, behavior: "smooth" });
    syncAdminViewUI();
  } else {
    if (viewAdmin) viewAdmin.classList.add("hidden");
    viewIndex.classList.remove("hidden");
    if (navTreeBtn) navTreeBtn.classList.add("active");
    if (navAdminBtn) navAdminBtn.classList.remove("active");
    if (allDancers.length > MAX_TREE_SLOTS) {
      startTreeRotationTimers();
    }
    startCarouselTimer();
  }
}

window.addEventListener("hashchange", handleRouteChange);

/* ==========================================================================
   2. ESTRATEGIA DE CARGA ÚNICA (getDocs) Y CACHÉ CON TTL (0 LECTURAS EXTRA)
   ========================================================================== */
function readCachedDancers() {
  try {
    const raw =
      sessionStorage.getItem(CACHE_STORAGE_KEY) ||
      localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.data) || !parsed.timestamp) return null;

    if (Date.now() - parsed.timestamp > CACHE_TTL_MS) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedDancers(dancersArray) {
  const serialized = JSON.stringify({
    timestamp: Date.now(),
    data: dancersArray
  });
  try {
    sessionStorage.setItem(CACHE_STORAGE_KEY, serialized);
  } catch { }
  try {
    localStorage.setItem(CACHE_STORAGE_KEY, serialized);
  } catch { }
}

function invalidateDancersCache() {
  try {
    sessionStorage.removeItem(CACHE_STORAGE_KEY);
    localStorage.removeItem(CACHE_STORAGE_KEY);
  } catch { }
}

async function fetchDancersOneTime({ forceRefresh = false, showFeedback = false } = {}) {
  if (!forceRefresh) {
    const cached = readCachedDancers();
    if (cached) {
      allDancers = cached;
      applyFilterAndRenderAll({ resetTreeSlots: true });
      return;
    }
  }

  if (isPlaceholderConfig) {
    allDancers = [];
    applyFilterAndRenderAll({ resetTreeSlots: true });
    return;
  }

  if (refreshIcon) refreshIcon.classList.add("is-spinning");
  if (refreshTreeBtn) refreshTreeBtn.disabled = true;

  try {
    const colRef = collection(db, BAILARINES_COLLECTION);
    const snapshot = await getDocs(colRef);
    const list = [];

    snapshot.forEach((docSnap) => {
      list.push({ id: docSnap.id, ...docSnap.data() });
    });

    list.sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es"));
    allDancers = list;
    writeCachedDancers(allDancers);
    applyFilterAndRenderAll({ resetTreeSlots: true });

    if (showFeedback) {
      showToast("🎄 Árbol actualizado con los últimos deseos", "success");
    }
  } catch (error) {
    console.error("Error al obtener bailarines con getDocs:", error);
    applyFilterAndRenderAll({ resetTreeSlots: true });
    showToast("No se pudo actualizar el árbol. Verifica tu conexión.", "error");
  } finally {
    if (refreshIcon) refreshIcon.classList.remove("is-spinning");
    if (refreshTreeBtn) refreshTreeBtn.disabled = false;
  }
}

if (refreshTreeBtn) {
  refreshTreeBtn.addEventListener("click", async () => {
    const now = Date.now();
    const elapsed = now - lastManualRefreshTime;

    if (elapsed < REFRESH_DEBOUNCE_MS) {
      const waitSec = Math.ceil((REFRESH_DEBOUNCE_MS - elapsed) / 1000);
      showToast(`El árbol ya está al día. Espera ${waitSec}s para refrescar de nuevo.`, "success");
      return;
    }

    lastManualRefreshTime = now;
    invalidateDancersCache();
    await fetchDancersOneTime({ forceRefresh: true, showFeedback: true });
  });
}

/* ==========================================================================
   3. LÓGICA DEL ÁRBOL DE 10 SLOTS FIJOS Y ROTACIÓN ASÍNCRONA EN MEMORIA
   ========================================================================== */
function getInitials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "🎄";
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getFirstName(name = "") {
  const parts = name.trim().split(/\s+/);
  return parts[0] || "Bailarín";
}

ornamentSlotButtons.forEach((btn, slotIndex) => {
  btn.addEventListener("mouseenter", () => {
    slotHovered[slotIndex] = true;
  });
  btn.addEventListener("mouseleave", () => {
    slotHovered[slotIndex] = false;
  });
  btn.addEventListener("click", () => {
    const dancer = slotAssignments[slotIndex];
    if (dancer) {
      openWishlistModal(dancer);
    }
  });
});

function populateOrnamentSlotDOM(slotIndex, dancer, colorVariantIndex = slotIndex) {
  const btn = ornamentSlotButtons[slotIndex];
  if (!btn) return;

  if (!dancer) {
    btn.classList.add("hidden");
    slotAssignments[slotIndex] = null;
    return;
  }

  slotAssignments[slotIndex] = dancer;
  btn.classList.remove("hidden");

  ORNAMENT_COLOR_CLASSES.forEach((cls) => btn.classList.remove(cls));
  const colorClass = ORNAMENT_COLOR_CLASSES[colorVariantIndex % ORNAMENT_COLOR_CLASSES.length];
  btn.classList.add(colorClass);

  const mesa = getMesaInfo(dancer.mesaPosada);
  btn.setAttribute(
    "aria-label",
    mesa
      ? `Ver deseos de ${dancer.nombre} (${mesa.nombre} - ${mesa.color})`
      : `Ver deseos de ${dancer.nombre}`
  );

  const sphereHtml = dancer.fotoUrl
    ? `<img src="${dancer.fotoUrl}" alt="${escapeHtml(dancer.nombre)}" />`
    : `<span>${escapeHtml(getInitials(dancer.nombre))}</span>`;

  const mesaDotHtml = mesa
    ? `<span class="ornament-mesa-dot ${mesa.cssClass}" title="${escapeHtml(mesa.nombre)} · ${escapeHtml(mesa.color)}" aria-hidden="true"></span>`
    : "";

  btn.innerHTML = `
    <div class="ornament-sphere">${sphereHtml}</div>
    <span class="ornament-label">${mesaDotHtml}${escapeHtml(getFirstName(dancer.nombre))}</span>
  `;

  applySearchHighlightToSlot(slotIndex);
}

function dancerMatchesQuery(dancer, query) {
  if (!query) return true;
  if ((dancer.nombre || "").toLowerCase().includes(query)) return true;
  const mesa = getMesaInfo(dancer.mesaPosada);
  if (mesa) {
    const mesaText = `${mesa.nombre} ${mesa.color}`.toLowerCase();
    if (mesaText.includes(query)) return true;
  }
  return false;
}

function applySearchHighlightToSlot(slotIndex) {
  const btn = ornamentSlotButtons[slotIndex];
  const dancer = slotAssignments[slotIndex];
  if (!btn || !dancer) return;

  const query = currentSearchQuery.trim().toLowerCase();
  if (!query) {
    btn.classList.remove("is-highlighted", "is-dimmed");
    return;
  }

  const matches = dancerMatchesQuery(dancer, query);
  btn.classList.toggle("is-highlighted", matches);
  btn.classList.toggle("is-dimmed", !matches);
}

function initializeTreeSlots() {
  stopTreeRotationTimers();

  const total = allDancers.length;
  dancerCountText.textContent =
    total === 1 ? "1 bailarín en el árbol" : `${total} bailarines en el árbol`;

  if (total <= MAX_TREE_SLOTS) {
    if (treeRotationHint) treeRotationHint.classList.add("hidden");
    for (let i = 0; i < MAX_TREE_SLOTS; i++) {
      if (i < total) {
        populateOrnamentSlotDOM(i, allDancers[i], i);
      } else {
        populateOrnamentSlotDOM(i, null, i);
      }
    }
    return;
  }

  if (treeRotationHint) treeRotationHint.classList.remove("hidden");
  for (let i = 0; i < MAX_TREE_SLOTS; i++) {
    populateOrnamentSlotDOM(i, allDancers[i], i);
  }
  rotationQueueCursor = MAX_TREE_SLOTS % total;

  startTreeRotationTimers();
}

function getNextAvailableDancerForTree() {
  const total = allDancers.length;
  if (total <= MAX_TREE_SLOTS) return null;

  const visibleIds = new Set(
    slotAssignments.filter(Boolean).map((d) => d.id || d.telefono)
  );

  for (let attempts = 0; attempts < total; attempts++) {
    const candidate = allDancers[rotationQueueCursor];
    rotationQueueCursor = (rotationQueueCursor + 1) % total;
    const candidateId = candidate.id || candidate.telefono;

    if (!visibleIds.has(candidateId)) {
      return candidate;
    }
  }
  return null;
}

function rotateSingleTreeSlot(slotIndex) {
  if (
    allDancers.length <= MAX_TREE_SLOTS ||
    slotHovered[slotIndex] ||
    currentSearchQuery.trim() !== "" ||
    !wishlistModal.classList.contains("hidden") ||
    viewIndex.classList.contains("hidden")
  ) {
    return;
  }

  const btn = ornamentSlotButtons[slotIndex];
  if (!btn) return;

  const nextDancer = getNextAvailableDancerForTree();
  if (!nextDancer) return;

  btn.classList.add("is-rotating-out");

  setTimeout(() => {
    const stillVisibleIds = new Set(
      slotAssignments
        .filter((d, idx) => d && idx !== slotIndex)
        .map((d) => d.id || d.telefono)
    );
    const chosen = stillVisibleIds.has(nextDancer.id || nextDancer.telefono)
      ? getNextAvailableDancerForTree() || nextDancer
      : nextDancer;

    const randomColorIdx = Math.floor(Math.random() * ORNAMENT_COLOR_CLASSES.length);
    populateOrnamentSlotDOM(slotIndex, chosen, slotIndex + randomColorIdx);

    requestAnimationFrame(() => {
      btn.classList.remove("is-rotating-out");
    });
  }, 750);
}

function startTreeRotationTimers() {
  stopTreeRotationTimers();
  if (allDancers.length <= MAX_TREE_SLOTS) return;

  for (let i = 0; i < MAX_TREE_SLOTS; i++) {
    const intervalMs = SLOT_ROTATION_INTERVALS[i] || 5000;
    slotTimers[i] = setInterval(() => {
      rotateSingleTreeSlot(i);
    }, intervalMs);
  }
}

function stopTreeRotationTimers() {
  slotTimers.forEach((timerId, idx) => {
    if (timerId) {
      clearInterval(timerId);
      slotTimers[idx] = null;
    }
  });
}

/* ==========================================================================
   4. CARRUSEL DINÁMICO DE BAILARINES (5 POR VISTA) + BUSCADOR EN MEMORIA
   ========================================================================== */
function getItemsPerCarouselPage() {
  const width = window.innerWidth;
  if (width <= 480) return 1;
  if (width <= 768) return 2;
  if (width <= 1024) return 3;
  return 5;
}

function applyFilterAndRenderAll({ resetTreeSlots = false } = {}) {
  const query = currentSearchQuery.trim().toLowerCase();

  if (resetTreeSlots) {
    initializeTreeSlots();
  } else {
    if (query) {
      const matches = allDancers.filter((d) => dancerMatchesQuery(d, query));
      matches.slice(0, MAX_TREE_SLOTS).forEach((matchDancer, idx) => {
        const alreadyInTree = slotAssignments.some(
          (s) => s && (s.id || s.telefono) === (matchDancer.id || matchDancer.telefono)
        );
        if (!alreadyInTree) {
          populateOrnamentSlotDOM(idx, matchDancer, idx);
        }
      });
    }
    for (let i = 0; i < MAX_TREE_SLOTS; i++) {
      applySearchHighlightToSlot(i);
    }
  }

  filteredDancers = query
    ? allDancers.filter((d) => dancerMatchesQuery(d, query))
    : [...allDancers];

  carouselCurrentPage = 0;
  renderCarouselPage();
  startCarouselTimer();

  if (isAdminAuthenticated) {
    renderAdminPanel();
  }
}

function getTotalCarouselPages() {
  const perPage = getItemsPerCarouselPage();
  return Math.max(1, Math.ceil(filteredDancers.length / perPage));
}

function getCardSummaryAndBadges(dancer) {
  const aceptaBroma = Boolean(dancer.regaloBroma?.aceptaBroma);

  if (dancer.sorprendeme) {
    const tags = [`<span class="mini-tag tag-surprise">🎁 ¡Sorpréndeme!</span>`];
    if (aceptaBroma) {
      tags.push(`<span class="mini-tag">🤡 Broma OK</span>`);
    }
    return {
      preview: "¡Sorpréndeme! Abierto(a) a cualquier detalle con cariño",
      badgesHtml: tags.join("")
    };
  }

  const ropa = dancer.ropaCalzado || dancer.intercambio || {};
  const aceptaRopa = Boolean(ropa.aceptaRopa);
  const aceptaCalzado = Boolean(
    ropa.aceptaCalzado !== undefined ? ropa.aceptaCalzado : ropa.aceptaZapatos
  );
  const tallaRopaStr =
    [ropa.tallaPlayera, ropa.tallaPantalon].filter(Boolean).join(" / ") ||
    ropa.tallaRopa ||
    "Sí";
  const tallaCalzadoStr = ropa.tallaCalzado || ropa.tallaZapatos || "Sí";

  const previewText =
    dancer.restricciones?.ideasExtra ||
    dancer.intercambio?.sugerencias ||
    dancer.postresDulces?.dulces ||
    dancer.gustos?.dulces ||
    dancer.comida?.favorita ||
    "Ver lista de deseos detallada...";

  const tags = [];
  if (aceptaRopa) {
    tags.push(`<span class="mini-tag">👕 ${escapeHtml(tallaRopaStr)}</span>`);
  }
  if (aceptaCalzado) {
    tags.push(`<span class="mini-tag">👟 ${escapeHtml(tallaCalzadoStr)}</span>`);
  }
  if (aceptaBroma) {
    tags.push(`<span class="mini-tag">🤡 Broma OK</span>`);
  }
  if (tags.length === 0 && dancer.souvenirs?.aceptaSouvenirs) {
    tags.push(`<span class="mini-tag">🧸 Souvenirs</span>`);
  }

  return {
    preview: previewText,
    badgesHtml: tags.join("")
  };
}

function renderCarouselPage() {
  const totalFiltered = filteredDancers.length;
  const perPage = getItemsPerCarouselPage();
  const totalPages = getTotalCarouselPages();

  if (carouselCurrentPage >= totalPages) {
    carouselCurrentPage = 0;
  }

  if (totalFiltered === 0) {
    dancersCarouselTrack.className = "dancers-carousel-track";
    carouselPrevBtn.classList.add("hidden");
    carouselNextBtn.classList.add("hidden");
    carouselDots.classList.add("hidden");

    const hasQuery = currentSearchQuery.trim() !== "";
    dancersCarouselTrack.innerHTML = `
      <div class="empty-tree-state">
        <h3>${hasQuery
        ? "No encontramos a ese bailarín 🎄"
        : "No hay bailarines cargados en el árbol 🎄"
      }</h3>
        <p>${hasQuery
        ? "Intenta buscar con otro nombre o limpia el buscador para ver a todos."
        : "Espera unos segundos mientras se cargan las esferas del intercambio."
      }</p>
      </div>
    `;
    return;
  }

  const isSinglePage = totalFiltered <= perPage;
  dancersCarouselTrack.classList.toggle("is-static-centered", totalFiltered <= 5);
  carouselPrevBtn.classList.toggle("hidden", isSinglePage);
  carouselNextBtn.classList.toggle("hidden", isSinglePage);
  carouselDots.classList.toggle("hidden", isSinglePage);

  const startIdx = carouselCurrentPage * perPage;
  const pageItems = filteredDancers.slice(startIdx, startIdx + perPage);

  dancersCarouselTrack.innerHTML = "";

  pageItems.forEach((dancer) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "dancer-card";

    const avatarHtml = dancer.fotoUrl
      ? `<img src="${dancer.fotoUrl}" alt="${escapeHtml(dancer.nombre)}" />`
      : `<span>${escapeHtml(getInitials(dancer.nombre))}</span>`;

    const { preview, badgesHtml } = getCardSummaryAndBadges(dancer);
    const mesaPillHtml = renderMesaPillHtml(dancer.mesaPosada, { size: "sm" });

    card.innerHTML = `
      <div class="card-avatar">${avatarHtml}</div>
      <div class="card-info">
        <div class="card-name">${escapeHtml(dancer.nombre)}</div>
        ${mesaPillHtml ? `<div class="card-mesa-row">${mesaPillHtml}</div>` : ""}
        <div class="card-preview">${escapeHtml(preview)}</div>
        <div class="card-tags">${badgesHtml}</div>
      </div>
    `;

    card.addEventListener("click", () => openWishlistModal(dancer));
    dancersCarouselTrack.appendChild(card);
  });

  if (!isSinglePage) {
    carouselDots.innerHTML = "";
    for (let p = 0; p < totalPages; p++) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = `carousel-dot ${p === carouselCurrentPage ? "active" : ""}`;
      dot.setAttribute("aria-label", `Ir a página ${p + 1}`);
      dot.addEventListener("click", () => {
        goToCarouselPage(p);
        startCarouselTimer();
      });
      carouselDots.appendChild(dot);
    }
  }
}

function goToCarouselPage(targetPage) {
  const totalPages = getTotalCarouselPages();
  if (totalPages <= 1) return;

  dancersCarouselTrack.classList.add("is-fading");
  setTimeout(() => {
    carouselCurrentPage = (targetPage + totalPages) % totalPages;
    renderCarouselPage();
    requestAnimationFrame(() => {
      dancersCarouselTrack.classList.remove("is-fading");
    });
  }, 180);
}

carouselPrevBtn.addEventListener("click", () => {
  goToCarouselPage(carouselCurrentPage - 1);
  startCarouselTimer();
});

carouselNextBtn.addEventListener("click", () => {
  goToCarouselPage(carouselCurrentPage + 1);
  startCarouselTimer();
});

carouselWrapper.addEventListener("mouseenter", () => {
  isCarouselHovered = true;
});

carouselWrapper.addEventListener("mouseleave", () => {
  isCarouselHovered = false;
});

function startCarouselTimer() {
  stopCarouselTimer();
  if (getTotalCarouselPages() <= 1) return;

  carouselTimer = setInterval(() => {
    if (
      !isCarouselHovered &&
      wishlistModal.classList.contains("hidden") &&
      !viewIndex.classList.contains("hidden")
    ) {
      goToCarouselPage(carouselCurrentPage + 1);
    }
  }, CAROUSEL_AUTO_MS);
}

function stopCarouselTimer() {
  if (carouselTimer) {
    clearInterval(carouselTimer);
    carouselTimer = null;
  }
}

let resizeTimeout = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    renderCarouselPage();
  }, 200);
});

/* ==========================================================================
   5. BUSCADOR EN TIEMPO REAL
   ========================================================================== */
searchInput.addEventListener("input", (e) => {
  currentSearchQuery = e.target.value;
  clearSearchBtn.classList.toggle("hidden", !currentSearchQuery);
  applyFilterAndRenderAll({ resetTreeSlots: false });
});

clearSearchBtn.addEventListener("click", () => {
  searchInput.value = "";
  currentSearchQuery = "";
  clearSearchBtn.classList.add("hidden");
  applyFilterAndRenderAll({ resetTreeSlots: false });
  searchInput.focus();
});

/* ==========================================================================
   6. MODAL DE DETALLE / WISHLIST ENRIQUECIDO (CON MODO "¡SORPRÉNDEME!" + BROMA + GÉNERO)
   ========================================================================== */
function renderStatusBadge(accepted, yesText = "Sí acepta", noText = "No por ahora") {
  return accepted
    ? `<span class="modal-status-badge badge-yes">✓ ${escapeHtml(yesText)}</span>`
    : `<span class="modal-status-badge badge-no">✕ ${escapeHtml(noText)}</span>`;
}

function getGenderDisplay(genero) {
  if (genero === "Hombre") return "🕺 Hombre";
  if (genero === "Mujer") return "💃 Mujer";
  return "✨ Sin especificar";
}

function openWishlistModal(dancer) {
  activeModalDancer = dancer;

  modalDancerName.textContent = dancer.nombre || "Bailarín Teocalli";

  if (dancer.fotoUrl) {
    modalAvatarImg.src = dancer.fotoUrl;
    modalAvatarImg.alt = dancer.nombre;
    modalAvatarImg.classList.remove("hidden");
    modalAvatarInitials.classList.add("hidden");
  } else {
    modalAvatarImg.src = "";
    modalAvatarImg.classList.add("hidden");
    modalAvatarInitials.textContent = getInitials(dancer.nombre);
    modalAvatarInitials.classList.remove("hidden");
  }

  // Subtags de Mesa en la Posada, Género y Permiso de Regalo de Broma en la cabecera del Modal
  const generoLabel = getGenderDisplay(dancer.genero);
  const aceptaBroma = Boolean(dancer.regaloBroma?.aceptaBroma);
  const ideasBromaVal = dancer.regaloBroma?.ideasBroma || "";
  const mesaInfo = getMesaInfo(dancer.mesaPosada);

  modalHeaderSubtags.innerHTML = `
    ${renderMesaPillHtml(dancer.mesaPosada, { showPending: true, size: "md" })}
    <span class="modal-subtag">${escapeHtml(generoLabel)}</span>
    ${aceptaBroma
      ? `<span class="modal-subtag subtag-joke">🤡 Acepta regalo de broma / chusco</span>`
      : `<span class="modal-subtag">🚫 Sin regalos de broma</span>`
    }
  `;

  modalUpdatedAt.textContent = formatTimestamp(dancer.updatedAt);

  const mesaBannerHtml = mesaInfo
    ? `
      <div class="modal-mesa-banner ${mesaInfo.cssClass}">
        <div class="modal-mesa-banner-left">
          <span class="modal-mesa-icon" aria-hidden="true">🍽️</span>
          <div>
            <span class="modal-mesa-eyebrow">Posada Teocalli · Lugar asignado</span>
            <strong class="modal-mesa-title">${escapeHtml(mesaInfo.nombre)} · Color ${escapeHtml(mesaInfo.color)}</strong>
          </div>
        </div>
        <span class="modal-mesa-number-badge">${mesaInfo.id}</span>
      </div>
    `
    : `
      <div class="modal-mesa-banner mesa-sin-asignar">
        <div class="modal-mesa-banner-left">
          <span class="modal-mesa-icon" aria-hidden="true">🍽️</span>
          <div>
            <span class="modal-mesa-eyebrow">Posada Teocalli</span>
            <strong class="modal-mesa-title">Mesa aún por asignar</strong>
          </div>
        </div>
        <span class="modal-mesa-number-badge">?</span>
      </div>
    `;

  const bromaSectionHtml = `
    <div class="wishlist-section">
      <h3 class="wishlist-heading">
        <span class="wishlist-heading-left"><span>🤡</span> Regalos de Broma / Chuscos</span>
        ${renderStatusBadge(aceptaBroma, "Da permiso de broma", "No acepta bromas")}
      </h3>
      <div class="wishlist-grid">
        <div class="wishlist-item wishlist-item-full ${aceptaBroma ? "wishlist-highlight" : ""}">
          <span class="wishlist-label">Permiso para regalo chusco o de burla</span>
          <p class="wishlist-value">${aceptaBroma
      ? `¡Sí acepta detalles chuscos o de broma! ${ideasBromaVal ? `· "${escapeHtml(ideasBromaVal)}"` : ""
      }`
      : "Prefiere un regalo tradicional (sin artículos de broma)."
    }</p>
        </div>
      </div>
    </div>
  `;

  // Caso A: El bailarín seleccionó "¡Sorpréndeme! 🎁"
  if (dancer.sorprendeme) {
    modalDynamicBody.innerHTML = `
      ${mesaBannerHtml}
      <div class="modal-surprise-hero">
        <span class="modal-surprise-icon">💚🎄🎁</span>
        <p class="modal-surprise-quote">
          "¡Vaya, un corazón bondadoso! Este bailarín no tiene quejas ni condiciones: ¡sorpréndelo!"
        </p>
      </div>
      ${bromaSectionHtml}
    `;
    wishlistModal.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    return;
  }

  // Caso B: Mostrar categorías detalladas con compatibilidad hacia atrás
  const comida = dancer.comida || {};
  const aceptaComida = comida.aceptaComida !== undefined ? Boolean(comida.aceptaComida) : true;
  const platillosVal = comida.favorita || dancer.gustos?.botanas || "Sin especificar";
  const dietaVal = comida.dieta || "Ninguna especificada";

  const frutas = dancer.frutas || {};
  const frutasFavVal = frutas.favoritas || "Sin especificar";
  const frutasNoVal = frutas.noCome || "Ninguna especificada";

  const bebidas = dancer.bebidas || {};
  const refrescosVal = bebidas.refrescos || "Sin especificar";
  const jugosVal = bebidas.jugosAguas || "Sin especificar";
  const calientesVal = bebidas.calientes || "Sin especificar";

  const postres = dancer.postresDulces || {};
  const aceptaPostres = postres.aceptaPostres !== undefined ? Boolean(postres.aceptaPostres) : true;
  const saboresPostreVal = postres.sabores || "Sin especificar";
  const dulcesVal =
    postres.dulces ||
    [dancer.gustos?.dulces, dancer.gustos?.picoso].filter(Boolean).join(" · ") ||
    "Sin especificar";

  const souvenirs = dancer.souvenirs || {};
  const aceptaSouvenirs =
    souvenirs.aceptaSouvenirs !== undefined ? Boolean(souvenirs.aceptaSouvenirs) : true;
  const souvenirOpciones = Array.isArray(souvenirs.opciones) ? souvenirs.opciones : [];

  const pop = dancer.gustosPop || {};
  const personajesVal = pop.personajesSeries || "Sin especificar";
  const musicaVal = pop.musicaArtistas || "Sin especificar";

  const ropa = dancer.ropaCalzado || dancer.intercambio || {};
  const aceptaRopa = Boolean(ropa.aceptaRopa);
  const tallaPlayeraVal = ropa.tallaPlayera || ropa.tallaRopa || "Por consultar";
  const tallaPantalonVal = ropa.tallaPantalon || "Por consultar";

  const aceptaCalzado = Boolean(
    ropa.aceptaCalzado !== undefined ? ropa.aceptaCalzado : ropa.aceptaZapatos
  );
  const tallaCalzadoVal = ropa.tallaCalzado || ropa.tallaZapatos || "Por consultar";

  const coloresFavVal = ropa.coloresFavoritos || ropa.colores || "Cualquier color";
  const coloresNoVal = ropa.coloresNoUsa || "Ninguno especificado";

  const restricciones = dancer.restricciones || {};
  const alergiasVal =
    restricciones.alergiasNoRecibir || dancer.gustos?.alergias || "Ninguna especificada";
  const ideasExtraVal =
    restricciones.ideasExtra ||
    dancer.intercambio?.sugerencias ||
    "Sorpréndeme con algo lindo dentro de mis gustos";

  const souvenirsBadgesHtml =
    aceptaSouvenirs && souvenirOpciones.length > 0
      ? `<div class="souvenir-badges-wrap">
          ${souvenirOpciones
        .map((item) => `<span class="souvenir-pill-badge">✦ ${escapeHtml(item)}</span>`)
        .join("")}
         </div>`
      : `<p class="wishlist-value">${aceptaSouvenirs ? "Abierto(a) a cualquier souvenir lindo" : "Prefiere que no sean souvenirs"
      }</p>`;

  modalDynamicBody.innerHTML = `
    ${mesaBannerHtml}

    <!-- Ideas Especiales & Restricciones Destacadas -->
    <div class="wishlist-section">
      <h3 class="wishlist-heading">
        <span class="wishlist-heading-left"><span>✨</span> Deseos Especiales y Restricciones</span>
      </h3>
      <div class="wishlist-grid">
        <div class="wishlist-item wishlist-item-full wishlist-highlight">
          <span class="wishlist-label">🎁 Ideas para el último regalo sorpresa (al menos $500 MXN)</span>
          <p class="wishlist-value">${escapeHtml(ideasExtraVal)}</p>
        </div>
        <div class="wishlist-item wishlist-item-full wishlist-item-alert">
          <span class="wishlist-label">⚠️ Alergias o cosas que NO le gustaría recibir</span>
          <p class="wishlist-value">${escapeHtml(alergiasVal)}</p>
        </div>
      </div>
    </div>

    ${bromaSectionHtml}

    <!-- 1. Comida y Antojos Salados -->
    <div class="wishlist-section">
      <h3 class="wishlist-heading">
        <span class="wishlist-heading-left"><span>🌮</span> Comida y Antojos Salados</span>
        ${renderStatusBadge(aceptaComida, "Acepta comida / delivery", "No comida preparada")}
      </h3>
      ${aceptaComida
      ? `<div class="wishlist-grid">
              <div class="wishlist-item">
                <span class="wishlist-label">Platillos y antojos favoritos</span>
                <p class="wishlist-value">${escapeHtml(platillosVal)}</p>
              </div>
              <div class="wishlist-item">
                <span class="wishlist-label">Dieta / Régimen especial</span>
                <p class="wishlist-value">${escapeHtml(dietaVal)}</p>
              </div>
            </div>`
      : `<p class="wishlist-value">Prefiere que no sea comida preparada / delivery.</p>`
    }
    </div>

    <!-- 2. Frutas y 3. Bebidas -->
    <div class="wishlist-section">
      <h3 class="wishlist-heading">
        <span class="wishlist-heading-left"><span>🍓</span> Frutas y Bebidas Preferidas</span>
      </h3>
      <div class="wishlist-grid">
        <div class="wishlist-item">
          <span class="wishlist-label">Frutas que le encantan</span>
          <p class="wishlist-value">${escapeHtml(frutasFavVal)}</p>
        </div>
        <div class="wishlist-item wishlist-item-alert">
          <span class="wishlist-label">Frutas que CERO come</span>
          <p class="wishlist-value">${escapeHtml(frutasNoVal)}</p>
        </div>
        <div class="wishlist-item">
          <span class="wishlist-label">🥤 Refrescos (marca y sabor)</span>
          <p class="wishlist-value">${escapeHtml(refrescosVal)}</p>
        </div>
        <div class="wishlist-item">
          <span class="wishlist-label">🧃 Jugos y Aguas frescas</span>
          <p class="wishlist-value">${escapeHtml(jugosVal)}</p>
        </div>
        <div class="wishlist-item wishlist-item-full">
          <span class="wishlist-label">☕ Bebidas calientes (café, té, chocolate, tisanas)</span>
          <p class="wishlist-value">${escapeHtml(calientesVal)}</p>
        </div>
      </div>
    </div>

    <!-- 4. Postres y Dulces -->
    <div class="wishlist-section">
      <h3 class="wishlist-heading">
        <span class="wishlist-heading-left"><span>🧁</span> Postres, Dulces y Botanas</span>
        ${renderStatusBadge(aceptaPostres, "Acepta postres", "Sin postres")}
      </h3>
      ${aceptaPostres
      ? `<div class="wishlist-grid">
              <div class="wishlist-item">
                <span class="wishlist-label">Sabores predilectos de postre</span>
                <p class="wishlist-value">${escapeHtml(saboresPostreVal)}</p>
              </div>
              <div class="wishlist-item">
                <span class="wishlist-label">Dulces, chocolates y botanas</span>
                <p class="wishlist-value">${escapeHtml(dulcesVal)}</p>
              </div>
            </div>`
      : `<p class="wishlist-value">Prefiere no recibir postres ni dulces por ahora.</p>`
    }
    </div>

    <!-- 5. Souvenirs y 6. Gustos Pop / Música -->
    <div class="wishlist-section">
      <h3 class="wishlist-heading">
        <span class="wishlist-heading-left"><span>🧸</span> Souvenirs, Música y Fandoms</span>
        ${renderStatusBadge(aceptaSouvenirs, "Acepta souvenirs", "Sin souvenirs")}
      </h3>
      <div class="wishlist-grid">
        <div class="wishlist-item wishlist-item-full">
          <span class="wishlist-label">Souvenirs que le gustaría recibir</span>
          ${souvenirsBadgesHtml}
        </div>
        <div class="wishlist-item">
          <span class="wishlist-label">🎬 Series, anime o personajes</span>
          <p class="wishlist-value">${escapeHtml(personajesVal)}</p>
        </div>
        <div class="wishlist-item">
          <span class="wishlist-label">🎵 Artistas y música favorita</span>
          <p class="wishlist-value">${escapeHtml(musicaVal)}</p>
        </div>
      </div>
    </div>

    <!-- 7. Ropa y Calzado -->
    <div class="wishlist-section">
      <h3 class="wishlist-heading">
        <span class="wishlist-heading-left"><span>👕</span> Ropa, Calzado y Colores</span>
      </h3>
      <div class="wishlist-grid">
        <div class="wishlist-item">
          <span class="wishlist-label">¿Acepta ropa?</span>
          <p class="wishlist-value">${aceptaRopa
      ? `Sí · Playera/Blusa: ${escapeHtml(tallaPlayeraVal)} | Pantalón: ${escapeHtml(
        tallaPantalonVal
      )}`
      : "Prefiere que no sea ropa"
    }</p>
        </div>
        <div class="wishlist-item">
          <span class="wishlist-label">¿Acepta calzado?</span>
          <p class="wishlist-value">${aceptaCalzado
      ? `Sí · Talla: ${escapeHtml(tallaCalzadoVal)}`
      : "Prefiere que no sea calzado"
    }</p>
        </div>
        <div class="wishlist-item">
          <span class="wishlist-label">🎨 Colores favoritos</span>
          <p class="wishlist-value">${escapeHtml(coloresFavVal)}</p>
        </div>
        <div class="wishlist-item wishlist-item-alert">
          <span class="wishlist-label">🚫 Colores que nunca usaría</span>
          <p class="wishlist-value">${escapeHtml(coloresNoVal)}</p>
        </div>
      </div>
    </div>
  `;

  wishlistModal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeWishlistModal() {
  wishlistModal.classList.add("hidden");
  document.body.style.overflow = "";
  activeModalDancer = null;
}

closeModalBtn.addEventListener("click", closeWishlistModal);

wishlistModal.addEventListener("click", (e) => {
  if (e.target === wishlistModal) {
    closeWishlistModal();
  }
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !wishlistModal.classList.contains("hidden")) {
    closeWishlistModal();
  }
});

/* ==========================================================================
   6.1 GENERACIÓN DE TARJETAS DE REGALO IMPRIMIBLES EN PDF (html2pdf.js)
   4 Hojas tamaño Carta (2 columnas x 3 filas = 6 tarjetas por hoja):
   - Hoja 1: 6 tarjetas diarias (Nov 10 a Nov 19)
   - Hoja 2: 6 tarjetas diarias (Nov 23 a Dic 1)
   - Hoja 3: 5 tarjetas diarias (Dic 2 a Dic 9) + 1 tarjeta guía de gustos
   - Hoja 4: Tarjeta especial de Gran Formato (10 de Diciembre — Gran Regalo Final)
   ========================================================================== */
const calendarioIntercambio = [
  // HOJA 1 (6 tarjetas diarias: Nov 10 a Nov 19)
  { fecha: "10 de Noviembre", dias: 30 },
  { fecha: "11 de Noviembre", dias: 29 },
  { fecha: "12 de Noviembre", dias: 28 },
  { fecha: "17 de Noviembre", dias: 23 },
  { fecha: "18 de Noviembre", dias: 22 },
  { fecha: "19 de Noviembre", dias: 21 },

  // HOJA 2 (6 tarjetas diarias: Nov 23 a Dic 1)
  { fecha: "23 de Noviembre", dias: 17 },
  { fecha: "24 de Noviembre", dias: 16 },
  { fecha: "25 de Noviembre", dias: 15 },
  { fecha: "26 de Noviembre", dias: 14 },
  { fecha: "30 de Noviembre", dias: 10 },
  { fecha: "1 de Diciembre", dias: 9 },

  // HOJA 3 (5 tarjetas diarias: Dic 2 a Dic 9)
  { fecha: "2 de Diciembre", dias: 8 },
  { fecha: "3 de Diciembre", dias: 7 },
  { fecha: "7 de Diciembre", dias: 3 },
  { fecha: "8 de Diciembre", dias: 2 },
  { fecha: "9 de Diciembre", dias: 1, textoCuenta: "¡Mañana es el gran día!" },

  // HOJA 4 (Tarjeta especial: Gran Regalo Final)
  { fecha: "10 de Diciembre", esFinal: true }
];

function buildHintsPoolForDancer(bailarin) {
  const hints = [];

  if (bailarin.sorprendeme) {
    hints.push("¡Modo Sorpréndeme! Recibe cualquier detalle con mucho cariño 🎁");
    if (bailarin.regaloBroma?.aceptaBroma) {
      hints.push("Permiso concedido: ¡Acepta detalles chuscos o de broma! 🤡");
    }
    return hints;
  }

  const postres = bailarin.postresDulces || {};
  if (postres.aceptaPostres !== false && postres.dulces) {
    hints.push(`Dulces favoritos: ${postres.dulces}`);
  } else if (bailarin.gustos?.dulces) {
    hints.push(`Dulces favoritos: ${bailarin.gustos.dulces}`);
  }

  if (postres.aceptaPostres !== false && postres.sabores) {
    hints.push(`Postres: le encanta sabor ${postres.sabores}`);
  }

  const bebidas = bailarin.bebidas || {};
  if (bebidas.refrescos) {
    hints.push(`Refresco favorito: ${bebidas.refrescos}`);
  }
  if (bebidas.jugosAguas) {
    hints.push(`Aguas / Jugos: ${bebidas.jugosAguas}`);
  }
  if (bebidas.calientes) {
    hints.push(`Bebida caliente: ${bebidas.calientes}`);
  }

  const frutas = bailarin.frutas || {};
  if (frutas.favoritas) {
    hints.push(`Frutas favoritas: ${frutas.favoritas}`);
  }
  if (frutas.noCome) {
    hints.push(`Ojo: CERO come ${frutas.noCome}`);
  }

  const comida = bailarin.comida || {};
  if (comida.aceptaComida !== false && comida.favorita) {
    hints.push(`Antojo salado: ${comida.favorita}`);
  }

  const souvenirs = bailarin.souvenirs || {};
  if (souvenirs.aceptaSouvenirs !== false && Array.isArray(souvenirs.opciones) && souvenirs.opciones.length > 0) {
    hints.push(`Souvenirs: ${souvenirs.opciones.join(", ")}`);
  }

  const pop = bailarin.gustosPop || {};
  if (pop.personajesSeries) {
    hints.push(`Fandom / Personajes: ${pop.personajesSeries}`);
  }
  if (pop.musicaArtistas) {
    hints.push(`Música / Artistas: ${pop.musicaArtistas}`);
  }

  const ropa = bailarin.ropaCalzado || bailarin.intercambio || {};
  if (ropa.aceptaRopa) {
    const tallas = [
      ropa.tallaPlayera || ropa.tallaRopa ? `Playera ${ropa.tallaPlayera || ropa.tallaRopa}` : "",
      ropa.tallaPantalon ? `Pantalón ${ropa.tallaPantalon}` : ""
    ].filter(Boolean).join(" · ");
    if (tallas) hints.push(`Tallas de ropa: ${tallas}`);
  }
  if (ropa.aceptaCalzado || ropa.aceptaZapatos) {
    const tz = ropa.tallaCalzado || ropa.tallaZapatos;
    if (tz) hints.push(`Talla de calzado: ${tz}`);
  }
  if (ropa.coloresFavoritos || ropa.colores) {
    hints.push(`Colores favoritos: ${ropa.coloresFavoritos || ropa.colores}`);
  }

  const rest = bailarin.restricciones || {};
  if (rest.alergiasNoRecibir || bailarin.gustos?.alergias) {
    hints.push(`Evitar / Alergias: ${rest.alergiasNoRecibir || bailarin.gustos.alergias}`);
  }
  if (rest.ideasExtra || bailarin.intercambio?.sugerencias) {
    hints.push(`Deseo especial: ${rest.ideasExtra || bailarin.intercambio.sugerencias}`);
  }

  if (bailarin.regaloBroma?.aceptaBroma) {
    hints.push("¡Da permiso de regalo de broma / chusco! 🤡");
  }

  if (hints.length === 0) {
    hints.push("Detalle preparado con mucho cariño para nuestra familia Teocalli 🎄");
  }

  return hints;
}

function buildDailyCardHtml(item, dancerNameStr, hintText) {
  const fechaStr = item.fecha || item.dia;
  const countdownText = item.textoCuenta
    ? item.textoCuenta
    : `¡Faltan ${item.dias} días!`;

  return `
    <div class="gift-card">
      <span class="pdf-cut-scissor" aria-hidden="true">✂️</span>
      <div>
        <div class="card-header-bar">
          <span>🎄 Intercambio Teocalli</span>
          <span class="card-badge-days">⏳ ${escapeHtml(countdownText)}</span>
        </div>

        <div class="card-body">
          <div class="card-field">
            <span class="card-field-label">Para:</span>
            <span class="card-field-val">${escapeHtml(dancerNameStr)}</span>
          </div>
          <div class="card-field">
            <span class="card-field-label">De:</span>
            <span class="card-field-handwrite">Tu Amigo Secreto 🤫 ___________________</span>
          </div>
          <div class="card-field">
            <span class="card-field-label">Fecha:</span>
            <span class="card-field-date">${escapeHtml(fechaStr)}</span>
          </div>
        </div>

        <div class="card-dedication">
          <div>✍️ Dedicatoria o pista del día:</div>
          <div class="card-lines"></div>
          <div class="card-lines"></div>
        </div>
      </div>

      <div class="card-footer-tip">
        💡 ${escapeHtml(hintText)}
      </div>
    </div>
  `;
}

function buildCardsTableHtml(itemsSlice, dancerNameStr, hintsPool, startCardIdx) {
  let rowsHtml = "";
  let currentIdx = startCardIdx;

  // Siempre 3 filas exactas de 2 celdas cada una (6 espacios por hoja)
  for (let row = 0; row < 3; row++) {
    const itemLeft = itemsSlice[row * 2];
    const itemRight = itemsSlice[row * 2 + 1];

    let leftCellInner = `<div class="card-cell-empty"></div>`;
    if (itemLeft) {
      const hintLeft = hintsPool[currentIdx % hintsPool.length];
      currentIdx++;
      leftCellInner = buildDailyCardHtml(itemLeft, dancerNameStr, hintLeft);
    }

    let rightCellInner = `<div class="card-cell-empty"></div>`;
    if (itemRight) {
      const hintRight = hintsPool[currentIdx % hintsPool.length];
      currentIdx++;
      rightCellInner = buildDailyCardHtml(itemRight, dancerNameStr, hintRight);
    }

    rowsHtml += `
      <tr>
        <td class="card-cell">${leftCellInner}</td>
        <td class="card-cell">${rightCellInner}</td>
      </tr>
    `;
  }

  return {
    tableHtml: `
      <table class="cards-table">
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    `,
    nextIdx: currentIdx
  };
}

function buildFinalGoldenTicketHtml(item, dancerNameStr, hintsPool) {
  const fechaStr = item.fecha || item.dia || "10 de Diciembre";
  const topHints = hintsPool.slice(0, 6);

  let hintRowsHtml = "";
  for (let i = 0; i < topHints.length; i += 2) {
    const leftH = topHints[i];
    const rightH = topHints[i + 1];
    hintRowsHtml += `
      <tr>
        <td style="width:50%; vertical-align:top;">
          <div class="card-footer-tip" style="background:#FFFFFF;">✦ ${escapeHtml(leftH)}</div>
        </td>
        <td style="width:50%; vertical-align:top;">
          ${rightH
        ? `<div class="card-footer-tip" style="background:#FFFFFF;">✦ ${escapeHtml(rightH)}</div>`
        : ""
      }
        </td>
      </tr>
    `;
  }

  return `
    <div class="pdf-final-ticket">
      <span class="pdf-cut-scissor" aria-hidden="true">✂️</span>
      <div class="pdf-final-ticket-inner">
        <div class="pdf-final-banner">
          ✨ ¡Llegó el Gran Día! - Regalo Principal ✨
        </div>

        <table class="pdf-final-body-table">
          <tbody>
            <tr>
              <td style="vertical-align:middle; padding-right:16px;">
                <div class="pdf-final-details">
                  <div>
                    <span class="card-field-label">Para nuestra estrella de Teocalli:</span>
                    <div class="pdf-final-recipient">${escapeHtml(dancerNameStr)}</div>
                  </div>
                  <div>
                    <span class="pdf-final-date-pill">📅 Fecha: ${escapeHtml(fechaStr)}</span>
                  </div>
                  <div class="pdf-final-reveal-line">
                    De: ¡Por fin! Tu amigo secreto es: <span class="pdf-final-reveal-blank"></span>
                  </div>
                </div>
              </td>
              <td style="width:104px; vertical-align:middle; text-align:right;">
                <div class="pdf-teocalli-seal" aria-hidden="true">
                  <img src="./tecalliBlanco.png?v=11" alt="Ballet Folclórico Teocalli" style="width:62px; height:62px; object-fit:contain;" />
                  <span class="pdf-seal-caption">Ballet Teocalli</span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <div class="pdf-final-dedication">
          <div style="font-size:10.5px; font-weight:800; color:#7A5C3E; text-transform:uppercase; margin-bottom:6px;">
            🌟 Dedicatoria especial de Navidad e Intercambio:
          </div>
          <div class="card-lines"></div>
          <div class="card-lines"></div>
          <div class="card-lines"></div>
        </div>
      </div>
    </div>

    <!-- Guía Rápida Recortable de Gustos para el Amigo Secreto -->
    <div class="pdf-secret-cheatsheet">
      <span class="pdf-cut-scissor" aria-hidden="true">✂️</span>
      <div class="card-header-bar" style="background:#165B33;">
        <span>📋 Guía de Bolsillo para el Amigo Secreto (No entregar)</span>
        <span class="card-badge-days">Wishlist de ${escapeHtml(dancerNameStr)}</span>
      </div>
      <table class="pdf-cheatsheet-table">
        <tbody>
          ${hintRowsHtml}
        </tbody>
      </table>
    </div>
  `;
}

async function generarPdfTarjetas(bailarin) {
  if (!bailarin) return;

  if (typeof window.html2pdf !== "function") {
    showToast("La librería de PDF aún se está cargando. Intenta en un segundo.", "error");
    return;
  }

  const originalBtnText = downloadPdfBtnText.textContent;
  downloadPdfBtnText.textContent = "Generando tarjetas imprimibles...";
  setButtonLoading(modalDownloadPdfBtn, downloadPdfSpinner, true);
  showToast("🖨️ Generando las 4 hojas de tarjetas en PDF...", "success");

  const stagingWrap = document.createElement("div");
  stagingWrap.className = "pdf-print-staging-wrap";

  const pdfDocument = document.createElement("div");
  pdfDocument.className = "pdf-print-document";

  const dancerNameStr = bailarin.nombre || "Bailarin_Teocalli";
  const hintsPool = buildHintsPoolForDancer(bailarin);

  const dailyItems = calendarioIntercambio.filter((f) => !f.esFinal);
  const finalItem = calendarioIntercambio.find((f) => f.esFinal) || {
    fecha: "10 de Diciembre",
    esFinal: true
  };

  // Distribución exacta en 4 Hojas (760x1060 px) usando <table class="cards-table">:
  // Hoja 1: 6 tarjetas (Nov 10 a Nov 19)
  // Hoja 2: 6 tarjetas (Nov 23 a Dic 1)
  // Hoja 3: 5 tarjetas (Dic 2 a Dic 9)
  // Hoja 4: Gran Regalo Final (10 de Diciembre)
  const totalHojas = 4;
  const sheetsConfig = [
    { numHoja: 1, items: dailyItems.slice(0, 6), isFinalSheet: false },
    { numHoja: 2, items: dailyItems.slice(6, 12), isFinalSheet: false },
    { numHoja: 3, items: dailyItems.slice(12, 17), isFinalSheet: false },
    { numHoja: 4, items: [], isFinalSheet: true }
  ];

  let globalCardIdx = 0;

  sheetsConfig.forEach((sheet) => {
    const sheetDiv = document.createElement("div");
    sheetDiv.className = "pdf-sheet";

    let bodyContentHtml = "";
    if (sheet.isFinalSheet) {
      bodyContentHtml = buildFinalGoldenTicketHtml(finalItem, dancerNameStr, hintsPool);
    } else {
      const { tableHtml, nextIdx } = buildCardsTableHtml(
        sheet.items,
        dancerNameStr,
        hintsPool,
        globalCardIdx
      );
      globalCardIdx = nextIdx;
      bodyContentHtml = tableHtml;
    }

    sheetDiv.innerHTML = `
      <div class="sheet-header">
        <span class="sheet-title">✨ Christmas Teocalli · Tarjetas Imprimibles</span>
        <span class="sheet-subtitle">Para: <strong>${escapeHtml(dancerNameStr)}</strong> · Hoja ${sheet.numHoja} de ${totalHojas}</span>
      </div>
      ${bodyContentHtml}
    `;

    pdfDocument.appendChild(sheetDiv);
  });

  stagingWrap.appendChild(pdfDocument);
  document.body.appendChild(stagingWrap);

  const opt = {
    margin: [0, 0, 0, 0], // El margen ya lo maneja el padding de .pdf-sheet
    filename: `Tarjetas_Intercambio_${(bailarin.nombre || "Teocalli").replace(/\s+/g, "_")}.pdf`,
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: {
      scale: 2,
      useCORS: true,
      scrollY: 0,
      scrollX: 0,
      windowWidth: 800 // Ancho virtual estable para que no colapse el layout
    },
    jsPDF: {
      unit: "px",
      format: [760, 1060], // Coincide exactamente con el tamaño de .pdf-sheet
      orientation: "portrait",
      hotfixes: ["px_scaling"]
    },
    pagebreak: { mode: ["css", "legacy"] }
  };

  try {
    await window.html2pdf().set(opt).from(pdfDocument).save();
    showToast("✅ ¡PDF de 4 hojas descargado! Todas las tarjetas listas para recortar ✂️", "success");
  } catch (err) {
    console.error("Error al generar el PDF de tarjetas:", err);
    showToast("No se pudo generar el PDF. Intenta nuevamente.", "error");
  } finally {
    stagingWrap.remove();
    downloadPdfBtnText.textContent = originalBtnText;
    setButtonLoading(modalDownloadPdfBtn, downloadPdfSpinner, false);
  }
}

if (modalDownloadPdfBtn) {
  modalDownloadPdfBtn.addEventListener("click", () => {
    if (!activeModalDancer) return;
    generarPdfTarjetas(activeModalDancer);
  });
}

/* ==========================================================================
   7. PANEL ADMINISTRADOR: ACCESO ÚNICO Y ASIGNACIÓN DE MESAS DE LA POSADA
   ========================================================================== */
function syncAdminViewUI() {
  if (!adminLoginForm || !adminDashboard) return;

  if (isAdminAuthenticated) {
    adminLoginForm.classList.add("hidden");
    adminDashboard.classList.remove("hidden");
    if (adminLogoutBtn) adminLogoutBtn.classList.remove("hidden");
    if (adminHeaderDesc) {
      adminHeaderDesc.textContent =
        "Selecciona el número de mesa de la posada para cada bailarín. Los cambios se guardan al instante y se muestran en el perfil público.";
    }
    renderAdminPanel();
  } else {
    adminLoginForm.classList.remove("hidden");
    adminDashboard.classList.add("hidden");
    if (adminLogoutBtn) adminLogoutBtn.classList.add("hidden");
    if (adminHeaderDesc) {
      adminHeaderDesc.textContent =
        "Inicia sesión con el usuario administrador para consultar la lista completa de bailarines y asignar su mesa para la posada.";
    }
    if (adminUserInput) {
      setTimeout(() => adminUserInput.focus(), 100);
    }
  }
}

if (toggleAdminPassBtn && adminPasswordInput) {
  toggleAdminPassBtn.addEventListener("click", () => {
    const isPass = adminPasswordInput.type === "password";
    adminPasswordInput.type = isPass ? "text" : "password";
    toggleAdminPassBtn.textContent = isPass ? "🙈" : "👁️";
  });
}

if (adminUserInput) {
  adminUserInput.addEventListener("input", () => {
    adminUserInput.classList.remove("input-error");
  });
}

if (adminPasswordInput) {
  adminPasswordInput.addEventListener("input", () => {
    adminPasswordInput.classList.remove("input-error");
  });
}

if (adminLoginForm) {
  adminLoginForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const userVal = (adminUserInput?.value || "").trim().toLowerCase();
    const passVal = adminPasswordInput?.value || "";

    if (userVal === ADMIN_USER && passVal === ADMIN_PASS) {
      isAdminAuthenticated = true;
      try {
        sessionStorage.setItem(ADMIN_SESSION_KEY, "1");
      } catch { }
      if (adminPasswordInput) adminPasswordInput.value = "";
      syncAdminViewUI();
      showToast("🔓 Sesión de administrador iniciada", "success");
    } else {
      if (adminUserInput) adminUserInput.classList.add("input-error");
      if (adminPasswordInput) {
        adminPasswordInput.classList.add("input-error");
        adminPasswordInput.focus();
      }
      showToast("❌ Usuario o contraseña de administrador incorrectos", "error");
    }
  });
}

if (adminLogoutBtn) {
  adminLogoutBtn.addEventListener("click", () => {
    isAdminAuthenticated = false;
    try {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch { }
    if (adminUserInput) adminUserInput.value = "";
    if (adminPasswordInput) adminPasswordInput.value = "";
    syncAdminViewUI();
    showToast("Sesión de administrador cerrada", "success");
  });
}

if (adminRefreshBtn) {
  adminRefreshBtn.addEventListener("click", async () => {
    adminRefreshBtn.disabled = true;
    invalidateDancersCache();
    await fetchDancersOneTime({ forceRefresh: true, showFeedback: true });
    adminRefreshBtn.disabled = false;
  });
}

if (adminSearchInput) {
  adminSearchInput.addEventListener("input", (e) => {
    adminSearchQuery = e.target.value;
    if (adminClearSearchBtn) {
      adminClearSearchBtn.classList.toggle("hidden", !adminSearchQuery);
    }
    renderAdminDancersList();
  });
}

if (adminClearSearchBtn) {
  adminClearSearchBtn.addEventListener("click", () => {
    if (adminSearchInput) adminSearchInput.value = "";
    adminSearchQuery = "";
    adminClearSearchBtn.classList.add("hidden");
    renderAdminDancersList();
    if (adminSearchInput) adminSearchInput.focus();
  });
}

function renderAdminPanel() {
  if (!isAdminAuthenticated || !adminMesaSummary || !adminDancersList) return;
  renderAdminMesaSummary();
  renderAdminDancersList();
}

function renderAdminMesaSummary() {
  if (!adminMesaSummary) return;

  const counts = { all: allDancers.length, unassigned: 0 };
  POSADA_MESAS.forEach((m) => {
    counts[m.id] = 0;
  });

  allDancers.forEach((d) => {
    const mesa = getMesaInfo(d.mesaPosada);
    if (mesa) {
      counts[mesa.id]++;
    } else {
      counts.unassigned++;
    }
  });

  const pillsHtml = [
    `
      <button type="button" class="admin-filter-pill ${adminMesaFilter === "all" ? "is-active" : ""}" data-filter="all">
        Todos <span class="admin-filter-count">${counts.all}</span>
      </button>
    `,
    ...POSADA_MESAS.map((m) => `
      <button type="button" class="admin-filter-pill ${m.cssClass} ${adminMesaFilter === m.id ? "is-active" : ""}" data-filter="${m.id}">
        <span class="mesa-dot" aria-hidden="true"></span>
        ${escapeHtml(m.nombre)} (${escapeHtml(m.color)})
        <span class="admin-filter-count">${counts[m.id]}</span>
      </button>
    `),
    `
      <button type="button" class="admin-filter-pill mesa-sin-asignar ${adminMesaFilter === "unassigned" ? "is-active" : ""}" data-filter="unassigned">
        Sin asignar <span class="admin-filter-count">${counts.unassigned}</span>
      </button>
    `
  ];

  adminMesaSummary.innerHTML = pillsHtml.join("");

  adminMesaSummary.querySelectorAll(".admin-filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.filter;
      const nextFilter = val === "all" || val === "unassigned" ? val : Number(val);
      adminMesaFilter = adminMesaFilter === nextFilter ? "all" : nextFilter;
      renderAdminPanel();
    });
  });
}

function renderAdminDancersList() {
  if (!adminDancersList) return;

  const query = adminSearchQuery.trim().toLowerCase();

  const list = allDancers.filter((d) => {
    if (query && !(d.nombre || "").toLowerCase().includes(query)) {
      return false;
    }
    const mesa = getMesaInfo(d.mesaPosada);
    if (adminMesaFilter === "unassigned") return !mesa;
    if (typeof adminMesaFilter === "number") return mesa?.id === adminMesaFilter;
    return true;
  });

  if (adminListCount) {
    adminListCount.textContent =
      list.length === 1 ? "1 bailarín" : `${list.length} bailarines`;
  }

  if (list.length === 0) {
    adminDancersList.innerHTML = `
      <div class="admin-empty-state">
        No se encontraron bailarines con ese filtro.
      </div>
    `;
    return;
  }

  adminDancersList.innerHTML = "";

  list.forEach((dancer) => {
    const dancerId = dancer.id || dancer.telefono;
    const currentMesa = getMesaInfo(dancer.mesaPosada);
    const currentMesaId = currentMesa ? currentMesa.id : "";

    const row = document.createElement("div");
    row.className = "admin-dancer-row";
    row.dataset.dancerId = dancerId;

    const avatarHtml = dancer.fotoUrl
      ? `<img src="${dancer.fotoUrl}" alt="${escapeHtml(dancer.nombre)}" />`
      : `<span>${escapeHtml(getInitials(dancer.nombre))}</span>`;

    const quickButtonsHtml = POSADA_MESAS.map((m) => `
      <button
        type="button"
        class="admin-mesa-btn ${m.cssClass} ${currentMesaId === m.id ? "is-selected" : ""}"
        data-mesa="${m.id}"
        title="${escapeHtml(m.nombre)} (${escapeHtml(m.color)})"
        aria-label="Asignar ${escapeHtml(m.nombre)} ${escapeHtml(m.color)} a ${escapeHtml(dancer.nombre)}"
        aria-pressed="${currentMesaId === m.id ? "true" : "false"}"
      >
        ${m.id}
      </button>
    `).join("");

    const selectOptionsHtml = [
      `<option value="" ${!currentMesa ? "selected" : ""}>Sin asignar</option>`,
      ...POSADA_MESAS.map(
        (m) =>
          `<option value="${m.id}" ${currentMesaId === m.id ? "selected" : ""}>${escapeHtml(m.nombre)} — ${escapeHtml(m.color)}</option>`
      )
    ].join("");

    row.innerHTML = `
      <div class="admin-dancer-identity">
        <div class="admin-dancer-avatar">${avatarHtml}</div>
        <div class="admin-dancer-info">
          <div class="admin-dancer-name">${escapeHtml(dancer.nombre || "Sin nombre")}</div>
          <div class="admin-dancer-current-mesa">
            ${renderMesaPillHtml(dancer.mesaPosada, { showPending: true, size: "sm" })}
          </div>
        </div>
      </div>

      <div class="admin-dancer-controls">
        <div class="admin-mesa-quick-btns" role="group" aria-label="Selector rápido de mesa">
          ${quickButtonsHtml}
          <button
            type="button"
            class="admin-mesa-btn admin-mesa-clear-btn ${!currentMesa ? "is-selected" : ""}"
            data-mesa=""
            title="Quitar mesa asignada"
            aria-label="Quitar mesa asignada a ${escapeHtml(dancer.nombre)}"
          >✕</button>
        </div>

        <select class="form-input admin-mesa-select" aria-label="Mesa asignada para ${escapeHtml(dancer.nombre)}">
          ${selectOptionsHtml}
        </select>
      </div>
    `;

    row.querySelectorAll(".admin-mesa-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const raw = btn.dataset.mesa;
        const nextMesa = raw ? Number(raw) : null;
        if ((currentMesa ? currentMesa.id : null) === nextMesa) return;
        assignDancerMesa(dancer, nextMesa, row);
      });
    });

    const selectEl = row.querySelector(".admin-mesa-select");
    if (selectEl) {
      selectEl.addEventListener("change", () => {
        const raw = selectEl.value;
        const nextMesa = raw ? Number(raw) : null;
        assignDancerMesa(dancer, nextMesa, row);
      });
    }

    adminDancersList.appendChild(row);
  });
}

async function assignDancerMesa(dancer, mesaNumber, rowEl) {
  const dancerId = dancer.id || dancer.telefono;
  if (!dancerId) return;

  const mesaValue = getMesaInfo(mesaNumber) ? Number(mesaNumber) : null;

  if (rowEl) {
    rowEl.classList.add("is-saving");
    rowEl.querySelectorAll("button, select").forEach((el) => {
      el.disabled = true;
    });
  }

  try {
    if (!isPlaceholderConfig) {
      const docRef = doc(db, BAILARINES_COLLECTION, dancerId);
      await setDoc(docRef, { mesaPosada: mesaValue }, { merge: true });
    }

    const idx = allDancers.findIndex((d) => (d.id || d.telefono) === dancerId);
    if (idx >= 0) {
      allDancers[idx] = { ...allDancers[idx], mesaPosada: mesaValue };
    }

    writeCachedDancers(allDancers);
    applyFilterAndRenderAll({ resetTreeSlots: true });

    const mesaInfo = getMesaInfo(mesaValue);
    if (mesaInfo) {
      showToast(
        `✅ ${dancer.nombre}: ${mesaInfo.nombre} (${mesaInfo.color}) guardada`,
        "success"
      );
    } else {
      showToast(`Mesa removida para ${dancer.nombre}`, "success");
    }
  } catch (error) {
    console.error("Error al asignar mesa en Firestore:", error);
    showToast("No se pudo guardar la mesa. Verifica tu conexión.", "error");
    renderAdminPanel();
  }
}

/* ==========================================================================
   UTILIDADES
   ========================================================================== */
function setButtonLoading(button, spinner, isLoading) {
  button.disabled = isLoading;
  spinner.classList.toggle("hidden", !isLoading);
}

function showToast(message, type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transition = "opacity 0.25s ease";
    setTimeout(() => toast.remove(), 260);
  }, 3400);
}

function formatTimestamp(ts) {
  if (!ts) return "";
  try {
    const date = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
    if (isNaN(date.getTime())) return "";
    return `Actualizado el ${date.toLocaleDateString("es-MX", {
      day: "numeric",
      month: "short",
      year: "numeric"
    })}`;
  } catch {
    return "";
  }
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/* ==========================================================================
   INICIALIZACIÓN
   ========================================================================== */
handleRouteChange();
fetchDancersOneTime({ forceRefresh: false });
