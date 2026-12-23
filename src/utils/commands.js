import { readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Collection, Routes } from 'discord.js';

export async function loadCommands() {
    const commands = new Collection();
    const directory = new URL('../commands/', import.meta.url);
    for (const file of readdirSync(directory).filter(name => name.endsWith('.js')).sort()) {
        const { default: command } = await import(new URL(file, directory));
        const name = command?.data?.name;
        if (!name || !command.execute || commands.has(name)) throw new Error(`Invalid or duplicate command in ${file}`);
        commands.set(name, command);
    }
    if (!commands.size) throw new Error('No commands found. Skipping registration.');
    return commands;
}

// Discord adds IDs, versions and default values. Compare the fields defined by
// our builders, preserving option and choice order but ignoring command order.
function definition(command) {
    const normalize = item => {
        const result = {};
        for (const [key, value] of Object.entries(item)) {
            if (value == null || value === false || (Array.isArray(value) && !value.length)) continue;
            if (key === 'options' || key === 'choices') result[key] = value.map(normalize);
            else if (key === 'channel_types' || key === 'contexts') result[key] = [...value].sort();
            else result[key] = value;
        }
        return result;
    };
    const { name, type = 1, description, options, default_member_permissions, nsfw, contexts } = command;
    return normalize({ name, type, description, options, default_member_permissions, nsfw,
        contexts: contexts ?? [0, 1, 2] });
}

export async function publishCommands(rest, applicationId, commands, { force = false } = {}) {
    const route = Routes.applicationCommands(applicationId);
    const body = commands.map(command => command.data.toJSON());
    if (!force) {
        const current = await rest.get(route);
        if (current.length === body.length && current.every(remote => {
            const local = body.find(item => item.name === remote.name);
            return local && isDeepStrictEqual(definition(remote), definition(local));
        })) return false;
    }
    await rest.put(route, { body });
    return true;
}
