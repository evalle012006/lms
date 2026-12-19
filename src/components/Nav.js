import React, { useReducer, useMemo, useCallback, useEffect, useState } from 'react';
import logo from "/public/images/logo.png";
import { 
    LayoutDashboard, 
    Store,
    Banknote,
    Bell,
    Building,
    Building2,
    BarChart3,
    BarChart,
    ClipboardList,
    ClipboardCheck,
    User,
    UserMinus,
    Users,
    Users2,
    Ticket,
    Settings,
    FileBarChart,
    Library,
    ChevronDown,
    ChevronRight,
    Cpu,
    ArrowRightLeft,
    Menu,
    Network,
    X,
    PanelLeftClose,
    PanelLeftOpen,
    ReceiptText,
    Eye,
    MessageSquare,
    Smartphone,
    Copy
} from 'lucide-react';
import { Edit, FileSpreadsheet } from 'lucide-react';
import Link from "next/link";
import { useRouter } from "next/router";
import { useDispatch, useSelector } from "react-redux";
import {
    setCurrentPage,
    setCurrentPageTitle,
    setCurrentSubMenu
} from "@/redux/actions/globalActions";
import { McbuWithdrawalIcon } from '@/lib/ui/icons/mcbu-withdrawal-icon';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { isSystemAdmin, isAdminLevel } from '@/lib/roles';

// Tooltip component for collapsed sidebar items
const Tooltip = ({ children, content, show = true }) => {
  const [isVisible, setIsVisible] = useState(false);
  const [tooltipPosition, setTooltipPosition] = useState({ top: 0, left: 0 });

  const handleMouseEnter = (e) => {
    if (!show) return;
    setIsVisible(true);
    if (e.currentTarget) {
      const rect = e.currentTarget.getBoundingClientRect();
      setTooltipPosition({
        top: rect.top + rect.height / 2,
        left: rect.right + 8
      });
    }
  };

  const handleMouseLeave = () => {
    setIsVisible(false);
  };

  const tooltipContent = isVisible && typeof window !== 'undefined' ? (
    <div 
      className="fixed px-2 py-1 text-sm text-white bg-gray-800 rounded shadow-lg whitespace-nowrap z-[70]"
      style={{
        left: tooltipPosition.left,
        top: tooltipPosition.top,
        transform: 'translateY(-50%)'
      }}
    >
      {content}
      <div className="absolute w-2 h-2 bg-gray-800 transform rotate-45 -left-1 top-1/2 -translate-y-1/2" />
    </div>
  ) : null;

  return (
    <div 
      className="relative"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {children}
      {tooltipContent && createPortal(tooltipContent, document.body)}
    </div>
  );
};

// Dropdown for collapsed submenu items
const CollapsedSubmenu = ({ item, activePath, isOpen, onClose, position }) => {
  if (!isOpen || typeof window === 'undefined') return null;

  const dropdownContent = (
    <>
      {/* Backdrop */}
      <div 
        className="fixed inset-0 z-[45] bg-black bg-opacity-10"
        onClick={(e) => {
          onClose();
        }}
      />
      
      {/* Dropdown */}
      <div 
        className="fixed bg-white rounded-md shadow-xl border border-gray-200 overflow-hidden min-w-[200px] w-max z-[60]"
        style={{
          top: Math.max(position.top, 10),
          left: Math.min(position.left, window.innerWidth - 220),
          maxHeight: '400px',
          overflowY: 'auto',
          pointerEvents: 'auto'
        }}
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <div className="py-1">
          {item.subMenuItems?.filter(subItem => !subItem.hidden).map((subItem, idx) => (
            <div 
              key={idx}
              className={`flex items-center px-4 py-3 text-sm cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap
                ${normUrl(activePath) === normUrl(subItem.url)? 'bg-teal-50 text-teal-600 border-l-2 border-teal-600' : 'text-gray-800'}
              `}
              style={{ pointerEvents: 'auto' }}
              onMouseEnter={() => console.log('Mouse enter:', subItem.label)}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              onMouseUp={(e) => {
                try {
                  e.stopPropagation();
                  onClose();
                  setTimeout(() => {
                    window.location.href = subItem.url;
                  }, 100);
                } catch (error) {
                  console.error('Error in onMouseUp handler:', error);
                }
              }}
            >
              <subItem.icon.notActive className={`w-4 h-4 mr-3 flex-shrink-0 ${normUrl(activePath) === normUrl(subItem.url)? 'text-teal-600' : 'text-gray-500'}`} />
              <span className="font-medium" style={{ pointerEvents: 'none' }}>{subItem.label}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );

  return createPortal(dropdownContent, document.body);
};

const normUrl = (u) => {
  if (u == null) return '__null__';
  const s = String(u);
  // Hash-only URLs are parent menu anchors — keep them unique so they never match a real path
  if (s.startsWith('#')) return s;

  const [pathAndQuery] = s.split('#');       // drop hash fragment
  const [rawPath, rawQuery] = pathAndQuery.split('?');
  const path = rawPath.replace(/\/$/, '') || '/';

  if (!rawQuery) return path;

  const params = new URLSearchParams(rawQuery);
  params.sort(); // stable ordering regardless of param sequence
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
};

// Menu configuration. Omitted flags default to: active=false, hasSub=false, hidden=false.
// iconOf(X): same icon for the active and inactive states.
const iconOf = (Icon) => ({ active: (props) => <Icon {...props} />, notActive: (props) => <Icon {...props} /> });

const MenuItems = [
    {
        label: "Dashboard",
        url: "/",
        icon: iconOf(LayoutDashboard),
        active: true,
        roles: []
    },
    {
        label: "Branches",
        url: "/branches",
        icon: iconOf(Store),
        roles: ["admin"]
    },
    {
        label: "Areas",
        url: "/areas",
        icon: iconOf(Building),
        hidden: true,
        roles: ["admin"]
    },
    {
        label: "Regions",
        url: "/regions",
        icon: iconOf(Building2),
        hidden: true,
        roles: ["admin"]
    },
    {
        label: "Divisions",
        url: "/divisions",
        icon: iconOf(Library),
        hidden: true,
        roles: ["admin"]
    },
    {
        label: "Groups",
        url: "/groups",
        icon: iconOf(Users2),
        roles: ["admin", "branch_manager", "loan_officer"]
    },
    {
        label: "Clients",
        url: "#clients",
        icon: iconOf(User),
        borderBottom: true,
        hasSub: true,
        roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager", "loan_officer"],
        subMenuItems: [
            {
                label: "CI Investigation",
                url: "/transactions/ci-investigation",
                icon: iconOf(ClipboardCheck),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager", "loan_officer"]
            },
            {
                label: "Prospect Clients",
                url: "/clients?status=pending",
                icon: iconOf(User),
                roles: []
            },
            {
                label: "Active Clients",
                url: "/clients?status=active",
                icon: iconOf(User),
                roles: []
            },
            {
                label: "Offset Accounts",
                url: "/clients?status=offset",
                icon: iconOf(User),
                roles: []
            }
        ]
    },
    {
        // One Transactions menu for every role: each entry's `roles` decides who sees it.
        // `labelByTransactionType` only relabels an entry for loan officers (daily vs weekly).
        label: "Transactions",
        url: "#transactions",
        icon: iconOf(ClipboardList),
        borderBottom: true,
        hasSub: true,
        roles: ["admin", "deputy_director", "regional_manager", "area_admin", "cashier", "finance", "branch_manager", "loan_officer"],
        subMenuItems: [
            {
                label: "Loan Approval",
                url: "/transactions/loan-applications",
                icon: iconOf(ClipboardCheck),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager", "loan_officer"]
            },
            {
                label: "Loan Officer Register",
                labelByTransactionType: { daily: "Loan Officer Register (Daily)", weekly: "Loan Officer Register (Weekly)" },
                url: "/transactions/cash-collection/",
                icon: iconOf(Ticket),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager", "loan_officer"]
            },
            {
                label: "Transaction Summary",
                url: "/transactions/summary",
                icon: iconOf(BarChart3),
                roles: ["branch_manager", "loan_officer"]
            },
            {
                label: "Denomination",
                url: "/transactions/denomination",
                icon: iconOf(Banknote),
                roles: []
            },
            {
                label: "MCBU/CSF Withdrawals",
                url: "/transactions/mcbu-withdrawal",
                icon: iconOf(McbuWithdrawalIcon),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager", "loan_officer"]
            },
            {
                label: "Transfer Client",
                url: "/transactions/transfer-client",
                icon: iconOf(ArrowRightLeft),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager"]
            },
            {
                label: "General Ledger Transaction",
                url: "/management-transactions",
                icon: iconOf(Banknote),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager"]
            },
            {
                label: "Fund Transfer",
                url: "/transactions/fund-transfer",
                icon: iconOf(Banknote),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager", "finance"]
            },
            {
                label: "Bad Debts",
                url: "/other-transactions/baddebt-collection",
                icon: iconOf(UserMinus),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager", "loan_officer"]
            },
            {
                label: "Unclaimed Transactions",
                url: "/transactions/unclaimed-transactions",
                icon: iconOf(ReceiptText),
                roles: []
            },
            {
                label: "TEST",
                url: "/transactions/branch-manager/cash-collection",
                icon: iconOf(Ticket),
                roles: ["admin"]
            },
        ]
    },
    {
        label: "Reports",
        url: "#reports",
        icon: iconOf(BarChart),
        active: true,
        hasSub: true,
        roles: [],
        subMenuItems: [
            {
                label: "FIS & MIS Report",
                url: "/reports/fis-mis",
                icon: iconOf(FileBarChart),
                roles: []
            },
            {
                label: "Daily Collection Sheet",
                url: "/transactions/daily-collection-sheet",
                icon: iconOf(FileSpreadsheet),
                roles: ["loan_officer", "branch_manager", "finance", "area_admin", "regional_manager", "deputy_director", "admin", "support"]
            },
            {
                label: "Transaction by Remarks",
                url: "/reports/transaction-remarks",
                icon: iconOf(FileBarChart),
                roles: []
            },
            {
                label: "Query Low Loan Balance",
                url: "/reports/low-loan-balance",
                icon: iconOf(FileBarChart),
                roles: []
            },
            {
                label: "Query Mispayments",
                url: "/reports/mispay-list",
                icon: iconOf(FileBarChart),
                roles: []
            },
            {
                label: "Duplicate Clients",
                url: "/reports/duplicate-clients",
                icon: iconOf(Copy),
                roles: ["admin", "deputy_director", "regional_manager", "area_admin", "branch_manager"]
            },
        ]
    },
    {
        label: "Notifications",
        url: "/notifications",
        icon: iconOf(Bell),
        hidden: true,
        roles: []
    },
    {
        label: "Tickets",
        url: "/tickets",
        icon: iconOf(Ticket),
        roles: []
    },
    {
        label: "Support Tools",
        url: "/support/cases",
        icon: iconOf(Edit),
        roles: ["admin", "support"]
    },
    {
        label: "Settings",
        url: "#settings",
        icon: iconOf(Settings),
        active: true,
        hasSub: true,
        roles: ["admin"],
        subMenuItems: [
            {
                label: "Users",
                url: "/settings/users",
                icon: iconOf(Users),
                roles: ["admin"]
            },
            {
                label: "Hierarchy",
                url: "/settings/hierarchy",
                icon: iconOf(Network),
                roles: ["admin"]
            },
            {
                label: "Manage Account Types",
                url: "/settings/management-account-types",
                icon: iconOf(Edit),
                roles: ["admin"]
            },
            {
                label: "Face Verify Attempts",
                url: "/settings/face-verify-attempts",
                icon: iconOf(Eye),
                roles: ["admin"]
            },
            {
                label: "SMS Settings",
                url: "/settings/sms",
                icon: iconOf(MessageSquare),
                roles: ["admin"],
                rootOnly: true
            },
            {
                label: "Mobile Login Settings",
                url: "/settings/mobile-login",
                icon: iconOf(Smartphone),
                roles: ["admin"],
                rootOnly: true
            },
            {
                label: "System",
                url: "/settings/system",
                icon: iconOf(Cpu),
                roles: ["admin"],
                rootOnly: true
            }
        ]
    }
];

// Helper functions for localStorage
const getStoredCollapseState = () => {
  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem('sidebarCollapsed');
      return stored ? JSON.parse(stored) : false;
    } catch (error) {
      console.error('Error reading collapse state from localStorage:', error);
      return false;
    }
  }
  return false;
};

const setStoredCollapseState = (isCollapsed) => {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('sidebarCollapsed', JSON.stringify(isCollapsed));
    } catch (error) {
      console.error('Error storing collapse state to localStorage:', error);
    }
  }
};

// Role-based visibility helper
const isItemVisibleForRole = (item, userShortCode, userRoot, isNotificationEnabled, parentRoles = null) => {
  // If notifications are disabled, hide notification-related items
  if (!isNotificationEnabled && item.label === 'Notifications') {
    return false;
  }
  
  // Root users can see everything except items specifically excluded
  if (userRoot) {
    // SMS / Mobile Login / System are for the root user only
    if (item.rootOnly && userRoot !== 'root') return false;
    return true;
  }

  // If item has no role restrictions, it's visible to all
  if (!item.roles || item.roles.length === 0) {
    return true;
  }

  // For submenu items, check if submenu role is in parent's allowed roles
  if (parentRoles && parentRoles.length > 0) {
    // If submenu has specific roles, they must also be in parent's roles
    if (item.roles && item.roles.length > 0) {
      const hasCommonRole = item.roles.some(role => parentRoles.includes(role));
      if (!hasCommonRole) {
        // Submenu role not in parent's roles, hide it
        return false;
      }
    }
  }

  return item.roles.includes(userShortCode);
};

const initialState = {
  activePath: null,
  isCollapsed: false,
  openSubmenus: {},
  collapsedDropdown: null
};

function reducer(state, action) {
  switch (action.type) {
    case 'SET_ACTIVE_PATH':
      return { ...state, activePath: action.payload };
    case 'TOGGLE_COLLAPSE':
      const newCollapsedState = !state.isCollapsed;
      setStoredCollapseState(newCollapsedState);
      return { 
        ...state, 
        isCollapsed: newCollapsedState,
        openSubmenus: {},
        collapsedDropdown: null
      };
    case 'SET_COLLAPSED':
      return { ...state, isCollapsed: action.payload };
    case 'TOGGLE_SUBMENU':
      return { 
        ...state, 
        openSubmenus: { 
          ...state.openSubmenus, 
          [action.payload]: !state.openSubmenus[action.payload] 
        } 
      };
    case 'SET_OPEN_SUBMENUS':
      return { ...state, openSubmenus: action.payload };
    case 'SET_COLLAPSED_DROPDOWN':
      return { ...state, collapsedDropdown: action.payload };
    case 'CLOSE_COLLAPSED_DROPDOWN':
      return { ...state, collapsedDropdown: null };
    default:
      return state;
  }
}

// Individual menu item component with full-width active background
const MenuItem = React.memo(({ item, index, activePath, isCollapsed, isMobile, onMenuClick, state, dispatch }) => {
  const router = useRouter();
  const menuItemRef = useRef(null);

  // Check if submenu should be open
  const isSubmenuOpen = state.openSubmenus[item.label] || false;
  const isCollapsedDropdownOpen = state.collapsedDropdown === item.label;

  const handleClick = (e) => {
    if (item.hasSub) {
      e.preventDefault();
      e.stopPropagation();
      
      if (isCollapsed && !isMobile) {
        // Calculate position for dropdown
        if (menuItemRef.current) {
          const rect = menuItemRef.current.getBoundingClientRect();
          const position = {
            top: rect.top,
            left: rect.right + 8
          };
          
          // Toggle collapsed dropdown
          if (isCollapsedDropdownOpen) {
            dispatch({ type: 'CLOSE_COLLAPSED_DROPDOWN' });
          } else {
            dispatch({ type: 'SET_COLLAPSED_DROPDOWN', payload: item.label });
          }
        }
      } else {
        // Toggle regular submenu
        dispatch({ type: 'TOGGLE_SUBMENU', payload: item.label });
      }
    } else {
      // Close mobile menu when clicking a non-submenu item
      if (isMobile && onMenuClick) {
        onMenuClick();
      }
      // Close collapsed dropdown when clicking a regular menu item
      if (isCollapsed && !isMobile) {
        dispatch({ type: 'CLOSE_COLLAPSED_DROPDOWN' });
      }
      // Remove hash from URL after navigation
      setTimeout(() => {
        const newUrl = window.location.href.split('#')[0];
        window.history.replaceState({}, document.title, newUrl);
      }, 0);
    }
  };

  const _a = normUrl(activePath), _u = normUrl(item.url);
  // Sub-pages (e.g. /reports/duplicate-clients/stats) keep their parent menu item highlighted.
  const isActive = _a === _u || (_u === '/support/cases' && _a.split('?')[0].startsWith('/support/')) || (_u === '/tickets' && _a.split('?')[0].startsWith('/tickets/')) || (_u === '/reports/duplicate-clients' && _a.split('?')[0].startsWith(_u + '/'));
  const IconComponent = isActive ? item.icon?.active : item.icon?.notActive;
  const displayLabel = item.displayLabel || item.label;

  // Collapsed view
  if (isCollapsed && !isMobile) {
    return (
      <li className={`${index === 0 ? 'mt-2' : 'mt-3'}`} ref={menuItemRef}>
        <Tooltip content={displayLabel} show={!isCollapsedDropdownOpen}>
          <div 
            className={`flex justify-center items-center p-3 cursor-pointer transition-all duration-200 relative
              ${isActive 
                ? 'bg-teal-600 text-white' 
                : 'text-white hover:bg-gray-700'
              }
              ${item.hasSub && isCollapsedDropdownOpen ? 'bg-gray-600' : ''}
            `}
            onClick={handleClick}
          >
            <IconComponent className="w-5 h-5" />
            {item.hasSub && (
              <ChevronDown className={`w-3 h-3 absolute -bottom-0.5 -right-0.5 text-white bg-teal-500 rounded-full p-0.5 transition-transform duration-200 ${isCollapsedDropdownOpen ? 'rotate-180' : ''}`} />
            )}
          </div>
        </Tooltip>
        
        {item.hasSub && isCollapsedDropdownOpen && (
          <CollapsedSubmenu 
            item={item} 
            activePath={activePath} 
            isOpen={isCollapsedDropdownOpen}
            onClose={() => dispatch({ type: 'CLOSE_COLLAPSED_DROPDOWN' })}
            position={{
              top: menuItemRef.current?.getBoundingClientRect().top || 0,
              left: (menuItemRef.current?.getBoundingClientRect().right || 0) + 8
            }}
          />
        )}
      </li>
    );
  }

  // Expanded view
  return (
    <li className={`${index === 0 ? 'mt-2' : 'mt-3'}`}>
      {item.hasSub ? (
        // Menu items with submenus - no Link wrapper
        <div 
          className={`flex items-center p-3 cursor-pointer transition-all duration-200 relative
            ${isActive 
              ? 'bg-teal-600 text-white' 
              : 'text-white hover:bg-gray-700'
            }
          `}
          onClick={handleClick}
        >
          <IconComponent className="w-5 h-5 flex-shrink-0 ml-1" />
          <span className="ml-3 font-medium flex-1">{displayLabel}</span>
          <ChevronDown className={`w-4 h-4 mr-1 transition-transform duration-200 ${isSubmenuOpen ? 'rotate-180' : ''}`} />
        </div>
      ) : (
        // Regular menu items - wrapped in Link
        <Link href={item.url}>
          <div 
            className={`flex items-center p-3 cursor-pointer transition-all duration-200 relative
              ${isActive 
                ? 'bg-teal-600 text-white' 
                : 'text-white hover:bg-gray-700'
              }
            `}
            onClick={handleClick}
          >
            <IconComponent className="w-5 h-5 flex-shrink-0 ml-1" />
            <span className="ml-3 font-medium flex-1">{displayLabel}</span>
          </div>
        </Link>
      )}
      
      {/* Submenu */}
      {item.hasSub && isSubmenuOpen && !isCollapsed && (
        <div className="ml-8 mt-2 relative z-[55]">
          {/* Left border indicator */}
          <div className="absolute left-0 top-0 bottom-0 w-1 bg-gray-400"></div>
          
          <ul className="space-y-1">
            {item.subMenuItems.filter(subItem => !subItem.hidden).map((subItem, idx) => (
              <li key={idx}>
                <Link href={subItem.url}>
                  <div 
                    className={`flex items-center p-2 cursor-pointer transition-all duration-200 relative z-[55]
                      ${normUrl(activePath) === normUrl(subItem.url)
                        ? 'bg-teal-500 text-white' 
                        : 'text-gray-300 hover:text-white hover:bg-gray-700'
                      }
                    `}
                    onClick={(e) => {
                      if (isMobile && onMenuClick) {
                        onMenuClick();
                      }
                      setTimeout(() => {
                        const newUrl = window.location.href.split('#')[0];
                        window.history.replaceState({}, document.title, newUrl);
                      }, 0);
                    }}
                  >
                    {/* Active indicator */}
                    {activePath === subItem.url && (
                      <div className="absolute left-0 top-0 bottom-0 w-1 bg-teal-400"></div>
                    )}
                    <subItem.icon.notActive className="w-4 h-4 flex-shrink-0 ml-1" />
                    <span className="ml-3 text-sm font-medium">{subItem.label}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
});

const NavComponent = ({ isVisible, toggleNav, isMobile, onCollapseChange }) => {
  const router = useRouter();
  const dispatch = useDispatch();
  const [state, localDispatch] = useReducer(reducer, initialState, (init) => ({ ...init, isCollapsed: getStoredCollapseState() }));
  const { activePath, isCollapsed, openSubmenus, collapsedDropdown } = state;
  const userState = useSelector(state => state.user.data);
  const systemSettings = useSelector(state => state.systemSettings?.data);

  const getActivePath = useCallback(() => {
    return normUrl(router.asPath);
  }, [router.asPath]);

  // Filter menu items based on user role
  const filteredMenuItems = useMemo(() => {
    if (!userState) {
      // console.log('❌ Nav Debug - No userState found, returning empty array');
      return [];
    }

    const userShortCode = userState?.role?.shortCode;
    const userRoot = isSystemAdmin(userState) ? 'root' : (isAdminLevel(userState) ? 'admin' : false);
    const userTransactionType = userState?.transactionType;
    const isNotificationEnabled = systemSettings?.enableNotifications !== false;
    console.log('Notification setting:', isNotificationEnabled);
    // console.log('🔍 Nav Debug - User info:', {
    //   userShortCode,
    //   userRoot,
    //   userTransactionType
    // });

    // First, filter items based on visibility
    const visibleItems = MenuItems.filter(item => {
      const isVisible = isItemVisibleForRole(item, userShortCode, userRoot, isNotificationEnabled);
      // console.log(`🔍 Nav Debug - Item "${item.label}" visibility:`, {
      //   isVisible,
      //   itemRoles: item.roles,
      //   userShortCode,
      //   userRoot,
      //   transactionType: item.transactionType,
      //   userTransactionType
      // });
      return isVisible;
    });

    // Then, process each visible item (filter subitems and apply transformations)
    const processedItems = visibleItems.map(item => {
      // Create a copy of the item
      let processedItem = { ...item };

      // Filter submenu items if the item has submenus
      if (item.hasSub && item.subMenuItems) {
        const filteredSubItems = item.subMenuItems.filter(subItem => {
          // Pass parent roles to submenu visibility check
          const subItemVisible = isItemVisibleForRole(subItem, userShortCode, userRoot, isNotificationEnabled, item.roles);
          // console.log(`🔍 Nav Debug - SubItem "${subItem.label}" of "${item.label}" visibility:`, {
          //   subItemVisible,
          //   subItemRoles: subItem.roles,
          //   parentRoles: item.roles,
          //   userShortCode
          // });
          return subItemVisible && !subItem.hidden;
        });
        
        // Update the processed item with filtered subitems
        processedItem.subMenuItems = filteredSubItems.map(sub =>
          sub.labelByTransactionType && userShortCode === 'loan_officer' && sub.labelByTransactionType[userTransactionType]
            ? { ...sub, label: sub.labelByTransactionType[userTransactionType] }
            : sub
        );
        
        // Hide parent if no visible subitems (but only if it originally had subitems)
        if (filteredSubItems.length === 0 && item.hasSub) {
          processedItem.hidden = true;
        }
      }

      return processedItem;
    });

    // Filter out any items that became hidden during processing
    const finalItems = processedItems.filter(item => !item.hidden);

    // console.log('🔍 Nav Debug - Final filtered menu items:', finalItems.map(item => ({
    //   label: item.label,
    //   displayLabel: item.displayLabel,
    //   roles: item.roles,
    //   subItemsCount: item.subMenuItems?.length || 0
    // })));

    return finalItems;
  }, [userState]);

  // Handle menu item click to close mobile nav
  const handleMenuClick = useCallback(() => {
    if (isMobile) {
      toggleNav();
    }
  }, [isMobile, toggleNav]);

  // Initialize collapse state from localStorage on component mount
  useEffect(() => {
    const storedCollapse = getStoredCollapseState();
    localDispatch({ type: 'SET_COLLAPSED', payload: storedCollapse });
  }, []);

  // Notify parent component when collapse state changes
  useEffect(() => {
    if (onCollapseChange) {
      onCollapseChange(isCollapsed);
    }
    // Also dispatch a custom event for backwards compatibility
    window.dispatchEvent(new CustomEvent('navCollapseChange', { 
      detail: { isCollapsed } 
    }));
  }, [isCollapsed, onCollapseChange]);

  // Set active path and update Redux state
  useEffect(() => {
    const currentPath = getActivePath();
    localDispatch({ type: 'SET_ACTIVE_PATH', payload: currentPath });

    // Find the current page and update Redux
    let page = MenuItems.find((i) => normUrl(i.url) === currentPath);
    let parentMenu = null;

    if (!page) {
      MenuItems.forEach(menu => {
        if (menu.subMenuItems) {
          const currentPage = menu.subMenuItems.find(m => normUrl(m.url) === currentPath);
          if (currentPage) {
            page = currentPage;
            parentMenu = menu;
          }
        }
      });
    }
    
    if (!page) {
      // Detail/child routes (e.g. /transactions/cash-collection/users/[id]) are not menu entries:
      // fall back to the closest menu entry whose path is a prefix of the current path.
      const pathOnly = (u) => normUrl(u).split('?')[0];
      const cur = pathOnly(currentPath);
      const candidates = [];
      MenuItems.forEach(menu => {
        candidates.push({ item: menu, menu: null });
        (menu.subMenuItems || []).forEach(sub => candidates.push({ item: sub, menu }));
      });
      let best = null;
      candidates.forEach(({ item, menu }) => {
        const u = pathOnly(item.url);
        if (!u || u.startsWith('#') || u === '/' || u === '__null__') return;
        if (cur === u || cur.startsWith(u + '/')) {
          if (!best || u.length > best.len) best = { item, menu, len: u.length };
        }
      });
      if (best) {
        page = best.item;
        parentMenu = best.menu;
      }
    }

    if (page) {
      dispatch(setCurrentPage(page.url));
      dispatch(setCurrentPageTitle(page.label));
    }

    // Auto-open parent submenu if we're on a submenu page
    if (parentMenu) {
      localDispatch({ type: 'SET_OPEN_SUBMENUS', payload: { [parentMenu.label]: true } });
    } else {
      // Only close submenus if we're NOT on a submenu page
      localDispatch({ type: 'SET_OPEN_SUBMENUS', payload: {} });
    }
    
    // Always close collapsed dropdown when route changes
    localDispatch({ type: 'CLOSE_COLLAPSED_DROPDOWN' });
  }, [activePath, dispatch, getActivePath, router.asPath]);

  // Auto-collapse on mobile and prevent collapse functionality on mobile
  useEffect(() => {
    if (isMobile) {
      localDispatch({ type: 'SET_COLLAPSED', payload: false });
    }
  }, [isMobile]);

  // Override collapse functionality for mobile
  const toggleCollapse = useCallback(() => {
    if (!isMobile) {
      localDispatch({ type: 'TOGGLE_COLLAPSE' });
    }
  }, [isMobile]);

  // Close collapsed dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (collapsedDropdown && isCollapsed) {
        const submenuElement = event.target.closest('.collapsed-submenu-container');
        if (!submenuElement) {
          localDispatch({ type: 'CLOSE_COLLAPSED_DROPDOWN' });
        }
      }
    };

    if (collapsedDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [collapsedDropdown, isCollapsed]);

  // Close collapsed dropdown when route changes or sidebar expands
  useEffect(() => {
    if (collapsedDropdown) {
      localDispatch({ type: 'CLOSE_COLLAPSED_DROPDOWN' });
    }
  }, [router.asPath, isCollapsed]);

  return (
    <React.Fragment>
      {/* Mobile menu toggle */}
      {isMobile && (
        <button
          className="fixed top-4 right-4 z-[60] bg-main p-2 rounded-md transition-all duration-300 ease-in-out"
          style={{ top: 'max(1rem, env(safe-area-inset-top))' }}
          onClick={toggleNav}
          aria-label="Toggle menu"
        >
          {isVisible ? (
            <X className="w-6 h-6 text-white" />
          ) : (
            <Menu className="w-6 h-6 text-white" />
          )}
        </button>
      )}

      {/* Safari-compatible backdrop — tapping outside closes nav */}
      {isMobile && isVisible && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-[54]"
          onClick={toggleNav}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <div className={`bg-main fixed top-0 left-0 h-full overflow-y-auto transition-all duration-300 ease-in-out transform z-[55] 
        ${isVisible || !isMobile ? 'translate-x-0' : '-translate-x-full'}
        ${isCollapsed && !isMobile ? 'w-16' : 'w-64'}`}
        style={{ height: '100dvh', WebkitOverflowScrolling: 'touch' }}
      >
        
        {/* Header */}
        <div className={`relative py-4 border-b border-gray-200 ${isCollapsed ? 'px-2' : 'px-4'}`}>
          {/* Collapse Toggle Button - Only show when NOT collapsed and on desktop */}
          {!isMobile && !isCollapsed && (
            <button
              onClick={toggleCollapse}
              className="absolute top-4 right-4 hidden lg:block p-1.5 rounded-md text-white hover:bg-gray-700 transition-colors duration-200 z-10"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
          
          {/* Expand button when collapsed - centered */}
          {!isMobile && isCollapsed && (
            <div className="flex justify-center mb-2">
              <button
                onClick={toggleCollapse}
                className="p-1.5 rounded-md text-white hover:bg-gray-700 transition-colors duration-200"
                aria-label="Expand sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </div>
          )}
          
          {/* Logo */}
          <div className="flex justify-center">
            {!isCollapsed ? (
              <Link href="/" className="no-underline text-white">
                <img src={logo.src} className="cursor-pointer duration-500" alt="Logo" />
              </Link>
            ) : (
              !isMobile && (
                <div className="w-10 h-10 bg-white rounded flex items-center justify-center">
                  <span className="text-main font-bold text-xs">ACPH</span>
                </div>
              )
            )}
          </div>
        </div>
        
        {/* Navigation */}
        <nav className="flex-grow py-4">
          <ul className="space-y-1">
            {filteredMenuItems.map((item, index) => (
              !item.hidden && (
                <MenuItem 
                  key={index} 
                  item={item} 
                  index={index} 
                  activePath={activePath} 
                  isCollapsed={isCollapsed} 
                  isMobile={isMobile} 
                  onMenuClick={handleMenuClick}
                  state={state}
                  dispatch={localDispatch}
                />
              )
            ))}
          </ul>
        </nav>
      </div>
    </React.Fragment>
  );
};

export { MenuItems, isItemVisibleForRole };
export default React.memo(NavComponent);