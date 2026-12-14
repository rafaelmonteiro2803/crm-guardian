import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

const opcoes = { auth: { persistSession: false, autoRefreshToken: false } };

export const supabaseConfigurado = () => Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

// Cliente sem usuário, usado só para login, refresh e validação de token
export const createAnonClient = () => createClient(SUPABASE_URL, SUPABASE_ANON_KEY, opcoes);

// Cliente que age como o usuário dono do token (o RLS do Supabase se aplica)
export const createUserClient = (accessToken) =>
  createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    ...opcoes,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
