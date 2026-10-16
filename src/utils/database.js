import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbFilePath = path.join(__dirname, '..', '..', 'database.json');

// Charger les données depuis le fichier JSON au démarrage
function loadDatabase() {
    try {
        if (fs.existsSync(dbFilePath)) {
            const fileData = fs.readFileSync(dbFilePath, 'utf8');
            return JSON.parse(fileData);
        }
    } catch (error) {
        console.error('Erreur lors du chargement de la base de données:', error);
    }
    return { configs: {}, rooms: {}, userSettings: {} };
}

// Sauvegarder les données dans le fichier JSON
function saveDatabase(data) {
    try {
        fs.writeFileSync(dbFilePath, JSON.stringify(data, null, 2), 'utf8');
    } catch (error) {
        console.error('Erreur lors de la sauvegarde de la base de données:', error);
    }
}

// Initialisation de la mémoire avec les données sauvegardées
const dbData = loadDatabase();

// 1. Obtenir la configuration Join-to-Create
export async function getJoinToCreateConfig(client, guildId) {
    return dbData.configs[guildId] || null;
}

// 2. Définir/Sauvegarder la configuration Join-to-Create
export async function setJoinToCreateConfig(client, guildId, config) {
    dbData.configs[guildId] = config;
    saveDatabase(dbData);
    return true;
}

// 3. Supprimer/Réinitialiser la configuration Join-to-Create
export async function removeJoinToCreateConfig(client, guildId) {
    delete dbData.configs[guildId];
    saveDatabase(dbData);
    return true;
}

// 4. Enregistrer un salon vocal temporaire
export async function registerTemporaryChannel(client, guildId, channelId, ownerId, triggerChannelId) {
    const userSettings = dbData.userSettings[`${guildId}:${ownerId}`] || { blacklist: [], coOwners: [] };

    dbData.rooms[channelId] = {
        guildId,
        ownerId,
        triggerChannelId,
        antiAbuse: false,
        blacklist: userSettings.blacklist,
        coOwners: userSettings.coOwners,
        createdAt: Date.now()
    };
    saveDatabase(dbData);
    return true;
}

// 5. Mettre à jour les paramètres d'un salon vocal temporaire
export async function updateTemporaryChannelSettings(client, guildId, channelId, ownerId, settings) {
    if (dbData.rooms[channelId]) {
        dbData.rooms[channelId] = { ...dbData.rooms[channelId], ...settings };
    }
    
    // Sauvegarder globalement par utilisateur pour que les paramètres persistent
    const userKey = `${guildId}:${ownerId}`;
    const userSettings = dbData.userSettings[userKey] || { blacklist: [], coOwners: [] };
    if (settings.blacklist) userSettings.blacklist = settings.blacklist;
    if (settings.coOwners) userSettings.coOwners = settings.coOwners;
    dbData.userSettings[userKey] = userSettings;

    saveDatabase(dbData);
    return true;
}

// 6. Désenregistrer un salon temporaire
export async function unregisterTemporaryChannel(client, guildId, channelId) {
    if (dbData.rooms[channelId]) {
        delete dbData.rooms[channelId];
        saveDatabase(dbData);
        return true;
    }
    return false;
}

// 7. Obtenir les informations d'un salon temporaire
export async function getTemporaryChannelInfo(client, guildId, channelId) {
    return dbData.rooms[channelId] || null;
}
