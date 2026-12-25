import { getStorage } from "firebase/storage";
import { FIREBASE_APP } from "./firebase.providers";

// Se carga al abrir las funciones que necesitan archivos.
export const STORAGE = getStorage(FIREBASE_APP);
export { ref, uploadBytes, getDownloadURL } from "firebase/storage";
