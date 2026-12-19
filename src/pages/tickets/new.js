// src/pages/tickets/new.js
// Raise a ticket. Any logged-in user. The requester never picks a priority: the category suggests it and support can change it.
import React from 'react';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { toast } from 'react-toastify';
import Layout from '@/components/Layout';
import TicketForm from '@/components/tickets/TicketForm';

export default function NewTicketPage() {
    const router = useRouter();
    return (
        <Layout>
            <div className="mx-auto w-full max-w-3xl space-y-4">
                <div className="flex items-center gap-3">
                    <Link href="/tickets" className="text-sm text-primary-2 hover:underline">← Tickets</Link>
                    <h1 className="text-2xl font-semibold tracking-tight text-gray-900">New ticket</h1>
                </div>
                <TicketForm
                    onCreated={(t) => { toast.success(`Ticket ${t.ticket_no} sent to the support team.`); router.push(`/tickets/${t._id}`); }}
                    onFollowed={(t) => { toast.success(`You will get updates from ${t.ticket_no}.`); router.push('/tickets'); }}
                    onCancel={() => router.push('/tickets')}
                />
            </div>
        </Layout>
    );
}
