import React, { useState, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { supabase } from './config/supabaseClient';
import Auth from './components/Auth/Auth';
import Pantry from './components/Pantry/Pantry.jsx';
import Recipes from './components/Recipes/Recipes.jsx';
import Meals from './components/Meals/Meals.jsx';
import MealPlan from "./components/MealPlan/MealPlan.jsx";
import UserGoals from "./components/Goals/UserGoals.jsx";
import NavTabs from './components/common/NavTabs.jsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.jsx';

// Shown in place of a single crashed section. The header and nav above it
// are a separate part of the tree, so they stay usable — switching tabs is
// often enough to recover without a full reload.
const sectionFallback = (
    <div className="bg-white rounded-2xl shadow-lg border border-line p-8 text-center">
        <h2 className="text-xl font-black text-stone-900 tracking-tight">This section hit a snag</h2>
        <p className="text-stone-600 text-sm font-medium mt-2">
            Try another tab, or reload the page if it keeps happening.
        </p>
    </div>
);

function withSectionBoundary(element) {
    return <ErrorBoundary fallback={sectionFallback}>{element}</ErrorBoundary>;
}

function App() {
    const [session, setSession] = useState(null);

    useEffect(() => {
        // 1. Check for an existing session on load
        supabase.auth.getSession().then(({ data: { session } }) => {
            setSession(session);
        });

        // 2. Listen for login/logout changes
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            setSession(session);
        });

        return () => subscription.unsubscribe();
    }, []);

    // 3. THE GATEKEEPER: If no user is logged in, show ONLY the Auth screen
    if (!session) {
        return <Auth />;
    }

    // 4. THE MAIN APP: Only visible if logged in
    return (
        <div className="min-h-screen bg-surface">
            <header className="bg-white border-b border-line">
                <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between gap-4">
                    <div>
                        <h1 className="text-lg font-black text-stone-900 tracking-tight">
                            Meal Planner
                        </h1>
                        <p className="text-stone-600 text-[10px] font-bold uppercase tracking-widest">
                            {session.user.email}
                        </p>
                    </div>

                    <button
                        onClick={() => supabase.auth.signOut()}
                        className="bg-white border border-line px-4 py-2 rounded-xl text-[10px] font-bold uppercase tracking-widest hover:bg-bad-soft hover:text-bad transition-all shadow-sm"
                    >
                        Logout
                    </button>
                </div>

                <NavTabs />
            </header>

            <main className="max-w-7xl mx-auto px-4 py-8">
                <Routes>
                    {/* The weekly plan is the app's home screen. The Playwright
                        sign-in fixtures land on "/" and wait for its heading, so
                        changing this default means updating them too. */}
                    <Route path="/" element={<Navigate to="/plan" replace />} />
                    <Route path="/plan" element={withSectionBoundary(<MealPlan />)} />
                    <Route path="/recipes" element={withSectionBoundary(<Recipes />)} />
                    <Route path="/pantry" element={withSectionBoundary(<Pantry />)} />
                    <Route path="/generator" element={withSectionBoundary(<Meals />)} />
                    <Route path="/goals" element={withSectionBoundary(<UserGoals />)} />

                    {/* A stale bookmark or a typo lands on the plan rather than
                        on a blank page. */}
                    <Route path="*" element={<Navigate to="/plan" replace />} />
                </Routes>
            </main>
        </div>
    );
}

export default App;
