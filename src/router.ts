import { createRouter, createWebHistory } from 'vue-router'
import Layout from './components/Layout.vue'
import Dashboard from './pages/Dashboard.vue'
import Holdings from './pages/Holdings.vue'
import FundDetail from './pages/FundDetail.vue'
import Transactions from './pages/Transactions.vue'
import CostAnalysis from './pages/CostAnalysis.vue'
import Settings from './pages/Settings.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: Layout,
      children: [
        { path: '', component: Dashboard },
        { path: 'holdings', component: Holdings },
        { path: 'fund/:code', component: FundDetail },
        { path: 'transactions', component: Transactions },
        { path: 'cost', component: CostAnalysis },
        { path: 'settings', component: Settings },
      ],
    },
  ],
})
