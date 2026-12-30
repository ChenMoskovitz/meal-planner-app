import React, { useState, useEffect } from 'react';
import { supabase } from '../../config/supabaseClient.js';
import { useToast } from '../common/ToastProvider.jsx';
import { reportError } from '../../utils/errorTracking.js';

function UserGoals() {
    const { showError } = useToast();
    const [goals, setGoals] = useState({
        target_calories: 2000,
        min_protein: 100,
        min_fiber: 25,
        max_fat: 70
    });
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState('');

    useEffect(() => {
        fetchGoals();
    }, []);

    async function getCurrentUser() {
        const {
            data: { user }
        } = await supabase.auth.getUser();

        return user;
    }

    async function fetchGoals() {
        const user = await getCurrentUser();
        if (!user) return;

        const { data, error } = await supabase
            .from('user_goals')
            .select('*')
            .eq('user_id', user.id)
            .maybeSingle();

        if (error) {
            reportError("Error fetching goals:", error);
            return;
        }

        if (data) {
            setGoals(data);
        }
    }

    async function saveGoals() {
        setLoading(true);
        const user = await getCurrentUser();

        if (!user) {
            console.error("No authenticated user");
            setLoading(false);
            return;
        }

        const { error } = await supabase
            .from('user_goals')
            .upsert(
                {
                    user_id: user.id,
                    target_calories: goals.target_calories,
                    min_protein: goals.min_protein,
                    min_fiber: goals.min_fiber,
                    max_fat: goals.max_fat
                },
                {
                    onConflict: 'user_id'
                }
            );
        if (error) {
            reportError("Error saving goals:", error);
            showError(`Could not save your targets: ${error.message}`);
        }
        if (!error) {
            setMessage('Goals updated successfully.');
            setTimeout(() => setMessage(''), 3000);
        }
        setLoading(false);
    }

    return (
        <div className="p-6 bg-white rounded-2xl shadow-sm border border-line mb-6">
            <h2 className="text-xl font-black text-stone-900 mb-4 flex items-baseline gap-2">
                Set Nutritional Targets <span className="text-xs font-normal text-stone-600">(Daily Per Person)</span>
            </h2>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                <div>
                    <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1 ml-1">Max Calories</label>
                    <input
                        aria-label="Max Calories"
                        type="number"
                        className="w-full p-2 border border-line rounded-xl font-bold"
                        value={goals.target_calories}
                        onChange={(e) => setGoals({...goals, target_calories: parseInt(e.target.value)})}
                    />
                </div>
                <div>
                    <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1 ml-1">Min Protein (g)</label>
                    <input
                        aria-label="Min Protein"
                        type="number"
                        className="w-full p-2 border border-line rounded-xl font-bold"
                        value={goals.min_protein}
                        onChange={(e) => setGoals({...goals, min_protein: parseFloat(e.target.value)})}
                    />
                </div>
                <div>
                    <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1 ml-1">Min Fiber (g)</label>
                    <input
                        aria-label="Min Fiber"
                        type="number"
                        className="w-full p-2 border border-line rounded-xl font-bold"
                        value={goals.min_fiber}
                        onChange={(e) => setGoals({...goals, min_fiber: parseFloat(e.target.value)})}
                    />
                </div>
                <div>
                    <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1 ml-1">Max Fat (g)</label>
                    <input
                        aria-label="Max Fat"
                        type="number"
                        className="w-full p-2 border border-line rounded-xl font-bold"
                        value={goals.max_fat}
                        onChange={(e) => setGoals({...goals, max_fat: parseFloat(e.target.value)})}
                    />
                </div>
            </div>

            <button
                onClick={saveGoals}
                disabled={loading}
                className="w-full bg-accent hover:bg-accent-dark text-white font-bold py-3 rounded-xl transition-all shadow-lg"
            >
                {loading ? 'Saving...' : 'Update Targets'}
            </button>
            {message && <p className="mt-3 text-center text-sm font-bold text-good animate-bounce">{message}</p>}
        </div>
    );
}

export default UserGoals;