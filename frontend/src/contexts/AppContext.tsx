import React, { createContext, useState, useContext, useEffect, useCallback, useMemo } from 'react';
import type { UserProfile, LoggedSnack, SnackDetails, Challenge, JournalEntry } from '../types';
import { applySnackToChallenges, healthyStreakDays, weekId, weeklyChallenges } from '../lib/rules';

// --- THEME CONTEXT ---
type Theme = 'light' | 'dark';
type ThemeContextType = {
  theme: Theme;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within a ThemeProvider');
  return context;
};

// --- USER CONTEXT ---
type UserContextType = {
  profile: UserProfile | null;
  loggedSnacks: LoggedSnack[];
  snackCoins: number;
  streak: number;
  challenges: Challenge[];
  journalEntries: JournalEntry[];
  setProfile: (profile: UserProfile) => void;
  logSnack: (snack: SnackDetails, mood: LoggedSnack['mood'], satisfaction: number) => void;
  updatePantry: (items: string[]) => void;
  addJournalEntry: (entry: JournalEntry) => void;
  fetchChallenges: () => void;
};

const UserContext = createContext<UserContextType | undefined>(undefined);

export const useUser = () => {
  const context = useContext(UserContext);
  if (!context) throw new Error('useUser must be used within a UserProvider');
  return context;
};

// Helper for local storage
const getStorageItem = <T,>(key: string, defaultValue: T): T => {
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : defaultValue;
  } catch (error) {
    console.warn(`Error reading ${key} from localStorage`, error);
    return defaultValue;
  }
};

const setStorageItem = <T,>(key: string, value: T) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn(`Error saving ${key} to localStorage`, error);
  }
};

// --- APP PROVIDER (combines Theme and User) ---
export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Theme State
  const [theme, setTheme] = useState<Theme>(() => getStorageItem('theme', 'light'));

  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove(theme === 'light' ? 'dark' : 'light');
    root.classList.add(theme);
    setStorageItem('theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prevTheme => prevTheme === 'light' ? 'dark' : 'light');
  };

  // User State - Initialize from storage
  const [profile, setProfileState] = useState<UserProfile | null>(() => getStorageItem('profile', null));
  const [loggedSnacks, setLoggedSnacks] = useState<LoggedSnack[]>(() => getStorageItem('loggedSnacks', []));
  const [snackCoins, setSnackCoins] = useState<number>(() => getStorageItem('snackCoins', 0));
  const [challenges, setChallenges] = useState<Challenge[]>(() => getStorageItem('challenges', []));
  const [challengesWeek, setChallengesWeek] = useState<string>(() => getStorageItem('challengesWeek', ''));
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>(() => getStorageItem('journalEntries', []));

  // Persistence Effects
  useEffect(() => setStorageItem('profile', profile), [profile]);
  useEffect(() => setStorageItem('loggedSnacks', loggedSnacks), [loggedSnacks]);
  useEffect(() => setStorageItem('snackCoins', snackCoins), [snackCoins]);
  useEffect(() => setStorageItem('challenges', challenges), [challenges]);
  useEffect(() => setStorageItem('challengesWeek', challengesWeek), [challengesWeek]);
  const streak = useMemo(() => healthyStreakDays(loggedSnacks), [loggedSnacks]);
  useEffect(() => setStorageItem('journalEntries', journalEntries), [journalEntries]);

  const setProfile = (newProfile: UserProfile) => {
    setProfileState(newProfile);
  };

  const logSnack = useCallback((snack: SnackDetails, mood: LoggedSnack['mood'], satisfaction: number) => {
    const newLog: LoggedSnack = {
      id: new Date().toISOString(),
      snack,
      timestamp: new Date().toISOString(),
      mood,
      satisfaction
    };
    setLoggedSnacks(prev => [newLog, ...prev]);

    const result = applySnackToChallenges(challenges, snack);
    setChallenges(result.challenges);
    setSnackCoins(c => c + result.coins + (snack.classification === 'Healthy' ? 10 : 0));
  }, [challenges]);
  
  const updatePantry = useCallback((items: string[]) => {
      setProfileState(prev => prev ? {...prev, pantryItems: items} : null);
  }, []);
  
  const addJournalEntry = useCallback((entry: JournalEntry) => {
      setJournalEntries(prev => [entry, ...prev]);
  }, []);

  // Rule-based weekly challenges (replaces the Gemini call); regenerated every Monday.
  const fetchChallenges = useCallback(() => {
    const week = weekId();
    if (profile && (challenges.length === 0 || challengesWeek !== week)) {
        setChallenges(weeklyChallenges(profile));
        setChallengesWeek(week);
    }
  }, [profile, challenges.length, challengesWeek]);


  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      <UserContext.Provider value={{ 
          profile, 
          loggedSnacks, 
          snackCoins, 
          streak, 
          challenges,
          journalEntries,
          setProfile, 
          logSnack,
          updatePantry,
          addJournalEntry,
          fetchChallenges
      }}>
        {children}
      </UserContext.Provider>
    </ThemeContext.Provider>
  );
};